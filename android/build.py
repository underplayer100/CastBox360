"""Builds CastBox360.apk without Gradle: only the Android SDK, a JDK and `pip install ziglang` are needed.

  python build.py                          signed with the usual debug key (fine for your own phone)
  python build.py --key my.jks --pass-file my.txt    signed with a release key
"""
import argparse, os, shutil, subprocess, sys, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'build'
ABIS = {'armeabi-v7a': ('arm-linux-musleabihf', 'generic+v7a+neon'), 'arm64-v8a': ('aarch64-linux-musl', 'generic'),
        'x86': ('x86-linux-musl', 'i686+sse2+ssse3'), 'x86_64': ('x86_64-linux-musl', 'x86_64_v2')}


def newest(folder):
    return max(folder.iterdir(), key=lambda p: [int(x) if x.isdigit() else 0 for x in p.name.replace('-', '.').split('.')])


def run(*command, **more):
    r = subprocess.run([str(c) for c in command], capture_output=True, text=True, **more)
    if r.returncode:
        sys.exit(f'{command[0]} failed:\n{r.stdout[-3000:]}{r.stderr[-3000:]}')
    return r.stdout


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--key')
    p.add_argument('--pass-file')
    a = p.parse_args()
    sdk = Path(os.environ.get('ANDROID_HOME') or Path(os.environ.get('LOCALAPPDATA', Path.home())) / 'Android/Sdk')
    tools, platform = newest(sdk / 'build-tools'), sdk / 'platforms/android-34/android.jar'
    exe = '.exe' if os.name == 'nt' else ''
    shutil.rmtree(OUT, ignore_errors=True)
    (OUT / 'classes').mkdir(parents=True)

    for abi, (target, cpu) in ABIS.items():
        lib = OUT / 'lib' / abi / 'libcastbox.so'
        lib.parent.mkdir(parents=True)
        run(sys.executable, '-m', 'ziglang', 'cc', '-target', target, f'-mcpu={cpu}', '-O3', '-shared', '-fPIC', '-nostdlib', '-ffreestanding',
            '-fno-builtin', '-fno-stack-protector', '-fno-unwind-tables', '-fno-asynchronous-unwind-tables', '-fvisibility=hidden', '-s', '-Wl,-z,defs', '-Wl,-soname,libcastbox.so', '-Wl,--hash-style=both',
            '-Wl,-z,max-page-size=16384', '-o', lib, HERE / 'jni/encoder.c')

    run(tools / f'aapt2{exe}', 'compile', '--dir', HERE / 'res', '-o', OUT / 'res.zip')
    run(tools / f'aapt2{exe}', 'link', '-o', OUT / 'base.apk', '-I', platform, '--manifest', HERE / 'AndroidManifest.xml', '-A', HERE / 'assets', '--java', OUT, OUT / 'res.zip')
    sources = [*(HERE / 'java').rglob('*.java'), *OUT.rglob('R.java')]
    run('javac', '-nowarn', '-source', '8', '-target', '8', '-bootclasspath', os.pathsep.join(map(str, (platform, tools / 'core-lambda-stubs.jar'))), '-encoding', 'utf-8', '-d', OUT / 'classes', *sources)
    run('java', '-cp', tools / 'lib/d8.jar', 'com.android.tools.r8.D8', '--release', '--min-api', '21', '--lib', platform, '--output', OUT,
        *(OUT / 'classes').rglob('*.class'))
    with zipfile.ZipFile(OUT / 'base.apk', 'a', zipfile.ZIP_DEFLATED) as z:
        z.write(OUT / 'classes.dex', 'classes.dex')
        for f in sorted((OUT / 'lib').rglob('*.so')):
            z.write(f, f.relative_to(OUT).as_posix())
    run(tools / f'zipalign{exe}', '-f', '4', OUT / 'base.apk', OUT / 'aligned.apk')
    key, secret, alias = a.key, f'file:{a.pass_file}', []
    if not key:
        key, secret = Path.home() / '.android/debug.keystore', 'pass:android'
        if not key.exists():
            key = HERE / 'debug.keystore' # kept: Android only updates an app that has the same signature
        if not key.exists():
            run('keytool', '-genkeypair', '-keystore', key, '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey', '-keyalg', 'RSA',
                '-validity', '10000', '-dname', 'CN=Android Debug')
    apk = HERE / 'CastBox360.apk'
    run('java', '-jar', tools / 'lib/apksigner.jar', 'sign', '--ks', key, '--ks-pass', secret, '--min-sdk-version', '21', '--out', apk, OUT / 'aligned.apk')
    Path(f'{apk}.idsig').unlink(missing_ok=True)
    print(f'done: {apk} ({apk.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main()
