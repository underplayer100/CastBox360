"""build.py - compiles the JPEG encoder of the extension to WebAssembly (encoder.wasm is already in the repository).

  python -m pip install ziglang
  python build.py
"""
import pathlib, subprocess, sys

here = pathlib.Path(__file__).resolve().parent
subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '-target', 'wasm32-freestanding', '-mcpu=generic+simd128+bulk_memory', '-O3',
                '-DNO_JNI', '-ffreestanding', '-fno-builtin', '-nostdlib', '-s', '-Wl,--no-entry', '-Wl,--initial-memory=33554432',
                *(f'-Wl,--export={n}' for n in ('setup', 'encode', 'encode_hd', 'fingerprint', 'fingerprint_hd', '__heap_base')),
                '-o', 'encoder.wasm', '../android/jni/encoder.c'], cwd=here, check=True)
print('done:', here / 'encoder.wasm')
