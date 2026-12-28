Native engine not built for this platform in the build environment.
Build: cmake -S native -B native/build && cmake --build native/build --config Release
Then copy yous-engine(.exe) into native/bin/<platform>-<arch>/.
The app reports the native engine unavailable and falls back explicitly.
