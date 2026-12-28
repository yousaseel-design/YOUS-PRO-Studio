// Work-stealing thread pool.
//
// Design: one deque per worker, each guarded by its own mutex.
//  - submit() pushes to a worker chosen round-robin (front of deque).
//  - A worker pops its own tasks from the BACK (LIFO: the most recently
//    submitted chunk is most likely cache-warm / smallest).
//  - When its own deque is empty, a worker STEALS from the FRONT of other
//    workers' deques (the oldest, typically largest, chunk), scanning
//    victims in a rotating order to spread contention.
//  - Idle workers sleep on a condition variable; submit() wakes one.
// Pending-task accounting (submitted but not finished) backs wait_idle().
#include "yous_engine.h"

#include <atomic>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#include <vector>

namespace yous {

struct ThreadPool::Impl {
  struct Worker {
    std::deque<std::function<void()>> deque;
    std::mutex mutex;
  };

  std::vector<std::unique_ptr<Worker>> workers;
  std::vector<std::thread> threads;
  std::atomic<std::size_t> submit_cursor{0};
  std::atomic<long long> pending{0};
  std::atomic<bool> stopping{false};

  std::mutex idle_mutex;
  std::condition_variable idle_cv;

  std::mutex wake_mutex;
  std::condition_variable wake_cv;

  bool try_pop_own(std::size_t self, std::function<void()>& task) {
    Worker& w = *workers[self];
    std::lock_guard<std::mutex> lock(w.mutex);
    if (w.deque.empty()) return false;
    task = std::move(w.deque.back());
    w.deque.pop_back();
    return true;
  }

  bool try_steal(std::size_t self, std::function<void()>& task) {
    const std::size_t n = workers.size();
    for (std::size_t i = 1; i < n; ++i) {
      Worker& victim = *workers[(self + i) % n];
      std::lock_guard<std::mutex> lock(victim.mutex);
      if (!victim.deque.empty()) {
        task = std::move(victim.deque.front());  // steal oldest
        victim.deque.pop_front();
        return true;
      }
    }
    return false;
  }

  void run_task(std::function<void()>& task) {
    task();
    if (pending.fetch_sub(1) == 1) {
      std::lock_guard<std::mutex> lock(idle_mutex);
      idle_cv.notify_all();
    }
  }

  void worker_loop(std::size_t self) {
    while (!stopping.load(std::memory_order_relaxed)) {
      std::function<void()> task;
      if (try_pop_own(self, task) || try_steal(self, task)) {
        run_task(task);
        continue;
      }
      // Nothing to do: brief spin (cheap when work is about to arrive),
      // then sleep until submit() wakes us.
      bool got = false;
      // Only spin while work is actually pending; spinning on an empty
      // pool just burns CPU quota that the running workers need.
      for (int spin = 0;
           spin < 100 && !stopping.load() && pending.load() > 0; ++spin) {
        if (try_pop_own(self, task) || try_steal(self, task)) {
          got = true;
          break;
        }
      }
      if (got) {
        run_task(task);
        continue;
      }
      std::unique_lock<std::mutex> lock(wake_mutex);
      wake_cv.wait_for(lock, std::chrono::milliseconds(2), [&] {
        return stopping.load() || pending.load() > 0;
      });
    }
  }
};

ThreadPool::ThreadPool(std::size_t workers)
    : impl_(std::make_unique<Impl>()) {
  if (workers == 0) workers = 1;
  if (workers > 256) workers = 256;
  impl_->workers.reserve(workers);
  for (std::size_t i = 0; i < workers; ++i)
    impl_->workers.push_back(std::make_unique<Impl::Worker>());
  impl_->threads.reserve(workers);
  for (std::size_t i = 0; i < workers; ++i)
    impl_->threads.emplace_back([this, i] { impl_->worker_loop(i); });
}

ThreadPool::~ThreadPool() {
  wait_idle();
  impl_->stopping.store(true);
  {
    std::lock_guard<std::mutex> lock(impl_->wake_mutex);
    impl_->wake_cv.notify_all();
  }
  for (auto& t : impl_->threads)
    if (t.joinable()) t.join();
}

std::size_t ThreadPool::workers() const { return impl_->workers.size(); }

void ThreadPool::submit(std::function<void()> task) {
  const std::size_t n = impl_->workers.size();
  const std::size_t target =
      impl_->submit_cursor.fetch_add(1, std::memory_order_relaxed) % n;
  impl_->pending.fetch_add(1);
  {
    Impl::Worker& w = *impl_->workers[target];
    std::lock_guard<std::mutex> lock(w.mutex);
    w.deque.push_front(std::move(task));
  }
  std::lock_guard<std::mutex> lock(impl_->wake_mutex);
  impl_->wake_cv.notify_one();
}

void ThreadPool::wait_idle() {
  // Help drain the queue from the calling thread too — this keeps latency
  // low when the caller would otherwise just block (e.g. bench loops).
  while (impl_->pending.load() > 0) {
    std::function<void()> task;
    bool got = false;
    for (std::size_t i = 0; i < impl_->workers.size() && !got; ++i) {
      Impl::Worker& w = *impl_->workers[i];
      std::lock_guard<std::mutex> lock(w.mutex);
      if (!w.deque.empty()) {
        task = std::move(w.deque.front());
        w.deque.pop_front();
        got = true;
      }
    }
    if (got) {
      impl_->run_task(task);
      continue;
    }
    std::unique_lock<std::mutex> lock(impl_->idle_mutex);
    impl_->idle_cv.wait_for(lock, std::chrono::milliseconds(1), [&] {
      return impl_->pending.load() == 0;
    });
  }
}

void ThreadPool::parallel_for(
    std::size_t count, std::size_t min_chunk,
    const std::function<void(std::size_t, std::size_t)>& fn) {
  if (count == 0) return;
  if (min_chunk == 0) min_chunk = 1;
  const std::size_t w = workers();
  // Aim for ~4 chunks per worker so stealing can balance uneven rows,
  // but never split below min_chunk.
  std::size_t chunks = (count + min_chunk - 1) / min_chunk;
  const std::size_t wanted = w * 4;
  if (chunks > wanted) chunks = wanted;
  if (chunks <= 1) {
    fn(0, count);
    return;
  }
  const std::size_t chunk_size = (count + chunks - 1) / chunks;
  for (std::size_t begin = 0; begin < count; begin += chunk_size) {
    const std::size_t end = std::min(count, begin + chunk_size);
    submit([&fn, begin, end] { fn(begin, end); });
  }
  wait_idle();
}

}  // namespace yous
