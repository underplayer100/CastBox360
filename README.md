# CastBox360

**Cast your PC screen, your Android phone, a browser tab or a video file to a homebrew Xbox 360, with sound.**

Like a Chromecast, but the receiver is your old Xbox 360.

- 720p picture, up to 60 fps (the console scales it to 1080p if your TV supports it)
- **H.264 or JPEG**, up to 1080p: you choose, or let it decide
- sound in sync, played on the TV only
- the console is found automatically, and a one-second network test picks the best settings for you
- browser extension for Opera GX, Chrome and Edge: send the whole tab, or **just the video**
- Android app (under 100 KB, Android 5.0 and newer): the whole phone on the TV, or **just one video** while you use the phone for something else
- video files are buffered ahead on the console, so small Wi-Fi drops do not show
- the TV does not dim while you cast, even if you do not touch the controller
- everything stays on your local network: no account, no server, no internet needed on the console

> Unofficial hobby project, not affiliated with Microsoft. It needs an Xbox 360 that can already run homebrew
> (for example with BadUpdate, RGH or JTAG). It does not modify the console: it is a normal program that you can delete.

**In short:** copy one folder to your Xbox drive, start CastBox360 on the Xbox, then cast from the Android app or the browser extension. That's it.

[What you need](#what-you-need) · [Install](#install) · [Use it](#use-it) · [Android phone](#android-phone) · [1080p](#set-your-console-to-1080p) · [Update](#update) · [Problems](#problems) · [What's next](#whats-next)

## What you need

- an Xbox 360 that runs homebrew, with a launcher such as Aurora
- something to cast from: an Android phone, or a computer with Chrome, Edge or Opera
- both on the same network (a cable is best, Wi-Fi works)

## Install

**No PC needed for this part**: a phone or a tablet is enough, if it can write to the drive of your Xbox.

1. **Download [CastBox360-xbox.zip](https://github.com/underplayer100/CastBox360/releases/latest/download/CastBox360-xbox.zip)** and extract it.
2. **Copy the whole `CastBox360` folder into the `Apps` folder of your Xbox drive**, by USB or FTP. You must get `Apps\CastBox360\default.xex`.
   - From a phone: plug the USB drive in with a USB-C (OTG) adapter and use a file manager. If the phone cannot read the drive, leave it in the Xbox and use an FTP app: Aurora has an FTP server (its address, name and password are in the settings of Aurora). Never accept to format the drive.
3. **Start Aurora**: CastBox360 is in your list, with your games.

Then get what you cast from: the [Android app](#android-phone), or the browser extension and the PC tools below.

<details>
<summary>CastBox360 is not in the Aurora list?</summary>

Aurora only looks in the folders you gave it. In Aurora, open the settings, go to the content paths, add the `Apps` folder with a scan depth of 2, then scan again.
You can also start `Apps\CastBox360\default.xex` from the Aurora file manager.
</details>

### PC tools (optional)

They send your whole screen or a video file from Windows, and need [Python 3.10 or newer](https://www.python.org/downloads/) (tick **Add python.exe to PATH** during the install).

1. Click the green **Code** button above, then **Download ZIP**, and extract it.
2. **Double-click `Install.bat`** and wait about 2 minutes. If Windows shows a blue warning, it is because the file comes from the internet: click **More info**, then **Run anyway**. It also builds the Xbox program from its source, in `xbox\CastBox360`, and can copy it to your drive.

### Browser extension (optional)

1. Open `opera://extensions` (or `chrome://extensions`, `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and choose the folder `extension` (it is also alone in [CastBox360-extension.zip](https://github.com/underplayer100/CastBox360/releases/latest/download/CastBox360-extension.zip)).

## Use it

Always start **CastBox360** on the Xbox first. The TV shows *Waiting for your PC or phone...*

| I want to send... | Do this |
| --- | --- |
| a video from a web page | click the extension, choose **The video**, then click your console |
| a whole tab | click the extension, choose **The whole tab**, then click your console |
| my whole screen | double-click `pc\Cast my screen.bat` |
| a video file | drop it on `pc\Send a video.bat` |

Press **B** on the controller to stop. Press **B** again to leave the program.

While you cast, the PC is silent and the sound comes out of the TV, so there is no echo. It comes back when you stop.

## Android phone

### Install the app (once)

1. On the phone, open [CastBox360.apk](https://github.com/underplayer100/CastBox360/releases/latest/download/CastBox360.apk).
2. Android warns you because the app does not come from the Play Store: allow your browser to install apps, then tap **Install**. The [source code](android) is here if you want to check it or build it yourself.

Before each cast, start **CastBox360** on the Xbox and check that the phone is on the same Wi-Fi.

### Cast a YouTube video

1. Open the video in the YouTube app.
2. Tap **Share**, under the video. Do not use the TV icon of YouTube: it cannot see the Xbox.
3. Choose **CastBox360** in the list. If it is not there, swipe to the end and tap **More**.
4. Accept the permissions, then tap **Start now** when Android talks about capturing the screen. It is only used for the sound: your phone screen is not sent.

The video starts on the TV and the phone is free: you can open another app.

### Cast a Twitch channel

The same way: open a channel that is **live**, tap **Share**, then **CastBox360**. Only the video is shown, without the chat.

### Cast something else

| I want to send... | Do this |
| --- | --- |
| a video from a web page | in the browser, **Share**, then **CastBox360** |
| a video stored on the phone | in the app, **Choose a video of the phone** |
| the whole phone: photos, games, any app | in the app, **Cast the whole phone**, then turn the phone sideways to fill the TV |

### During the cast

Open the CastBox360 app to control the video:

- **Pause / play**, **-10 s** and **+10 s**
- **Subtitles on the TV**: off by default. Tick the box to show them, at any time
- to change the video, share another one: it replaces the first
- to stop: **Stop** in the app, its notification, or **B** on the controller

### Good to know

- YouTube, Twitch and the web pages play in their own official player, without your account: private, paid or age-restricted videos may not work.
- **Sound** needs Android 10 or newer, and the phone is silent meanwhile. Android calls this permission "record audio", but the microphone is never opened. On older phones the sound stays on the phone. A few apps do not let others capture their sound.
- When you cast the whole phone, everything visible is on the TV, **notifications included**. Turn on "Do not disturb" if you want privacy. The black bars on the sides of long phones are removed by themselves.
- The app is in English or French, like your phone. The extension and the PC tools do the same.

## Set your console to 1080p

Check this once: the console may be set to a lower resolution than your TV can show. A higher one makes everything sharper, not only the cast.

1. Connect the console with an **HDMI** cable.
2. Go to the official Xbox dashboard. The easiest way is to do this right after turning the console on, before starting your homebrew.
3. Open **Settings**, then **System**, then **Console Settings**, then **Display**.
4. Choose **HDTV Settings**, then **1080p**. If the picture disappears, wait a few seconds without touching anything: the console goes back to the old setting.
5. Still in **Display**, open **Screen Format** and choose **Widescreen**.
6. Start **CastBox360**: the first line at the top must say `Output 1920x1080p 16/9`.

The setting is saved. If the console goes back to a low resolution after a restart, turn off **Display Discovery** in the same menu.

## 720p or 1080p

By default the cast is in 720p, which is the smoothest, and the console enlarges it with a sharp filter. For films you can choose 1080p:

- **browser extension**: choose **1080p** under **Picture**.
- **PC screen**: choose **H.264 1080p** when `Cast my screen.bat` asks.
- **video files**: `python send_video.py movie.mp4 --1080p`.

1080p has 2.25 times more pixels. In H.264 it needs about 1 MB/s. In JPEG it needs around 3 MB/s, a cable helps a lot, and the cast goes back to 720p by itself if the network or the PC does not follow. The phone is always in 720p.

## H.264 or JPEG

You can choose how the picture is sent, in the extension, in the app and when you cast the PC screen:

| Encoding | Good for | Good to know |
| --- | --- | --- |
| **Automatic** | everybody | H.264 for a video, JPEG for a tab, a phone or a PC screen |
| **H.264** | films, videos, slow Wi-Fi | finer picture, 3 times less network. Up to 60 fps in 720p and 30 in 1080p, and the TV is 0.5 to 2 seconds late (about 5 seconds with **No cuts**) |
| **JPEG** | games, using the PC on the TV | the shortest delay, up to 60 fps |

**No cuts** (in the extension, for a video in H.264) keeps 4 seconds ahead in the memory of the Xbox: when the Wi-Fi stops for a moment, you see nothing. Choose **Live** if you prefer less delay. You can change the settings during the cast: the video waits a few seconds while the TV gets ready again.

**Direct mode** (in the extension, chosen by itself): when the video of the page is a plain MP4 file in H.264, the file goes to the Xbox as it is and your computer does not play it any more. Move in the video of the page and the TV follows, after about 15 seconds. Sites such as YouTube, Netflix or Twitch do not give a plain file, so your computer has to play their videos.

**Several videos on the page?** When one does not stand out, the extension asks which one: point at a line of the list and its video lights up in the page. If it finds no video, it sends the whole tab.

With H.264 the TV shows another screen for about 3 seconds at the start: the console is starting its video decoder. It goes back to CastBox360 by itself at the end.
Video files sent with `Send a video.bat` still use JPEG. When you cast the whole phone in H.264, the black bars on its sides are not removed.

## Network: it adapts by itself

When a cast starts, a short test measures your network and chooses the frame rate, the quality and the buffer. Then the quality keeps following the network. You have nothing to set.

| Result | Speed on the PC tools | What to do |
| --- | --- | --- |
| excellent | above 5 MB/s | nothing |
| good | 2.5 to 5 MB/s | nothing |
| limited | 1.2 to 2.5 MB/s | works, with a softer picture when everything moves |
| slow | below 1.2 MB/s | use a cable for the console or the PC, or move closer to the Wi-Fi |

## Update

The extension, the app and the PC tools look at [version.json](version.json) here, on GitHub (once a day for the extension and the app), and tell you when a new version is out. Nothing else is sent. What changed is in the [changelog](CHANGELOG.md).

- **Extension**: download the project again, replace the `extension` folder, then press the reload arrow of CastBox360 on the extensions page.
- **Android**: install the new [CastBox360.apk](https://github.com/underplayer100/CastBox360/releases/latest/download/CastBox360.apk) over the old one.
- **Xbox program**: download [CastBox360-xbox.zip](https://github.com/underplayer100/CastBox360/releases/latest/download/CastBox360-xbox.zip) again and copy the folder over the old one. The app and the extension also work with an older Xbox program, but without H.264.
- **PC tools**: download the project again and run `Install.bat`.

## Problems

- **No Xbox found**: is **CastBox360** open on the console? Are both on the same network? You can also give the address by hand: `python cast_screen.py --ip 192.168.1.50`.
- **Black picture, sound OK**: paid services (Netflix, Disney+...) protect their videos, and the browser refuses to capture them. This project does not work around that.
- **Movies on the PC are too heavy at 60 fps**: the tool switches to a steady 30 fps by itself.
- **The PC stays silent after a crash**: click the speaker icon in Windows to turn the sound back on.
- Anyone on your local network can send a picture to the console while **CastBox360** is open. Close it when you are done.

## What's next

- Testing on more phones, consoles and exploits. Your reports decide what gets fixed first.

Found a bug or have an idea? Open an [issue](https://github.com/underplayer100/CastBox360/issues) and say which console, launcher and browser you use.

## How it works

- `xbox/src` is the receiver, in C: a tiny web and WebSocket server, a JPEG decoder that uses the vector units of the five free hardware threads, and an audio and video clock.
- `xbox/build.py` compiles it with Zig and grafts it into a copy of [Butterscotch 360](https://github.com/David2dev-svg/butterscotch-360-refresh-hotfix), an open source homebrew program, which gives us a window, the network and the controller. The file is downloaded from its own page and checked. No Xbox program is stored in this repository: GitHub builds the one of each release with this script, and checks that it is the one we tried on a real console.
- H.264 uses a second program of the same folder, `h264.xex`: `xbox/src/h264.c` grafted the same way into [GPU Player 360](https://github.com/HG-ERIK/gpu-player-360). The player thinks it reads a file, and we give it what the network brings. `default.xex` starts it when needed.
- `android` is the phone app: Java, plus a tiny JPEG encoder in C (NEON on phones). H.264 uses the video chip of the phone. The JPEG encoder, compiled to WebAssembly by `extension/build.py`, is used by the extension. `python android/build.py` builds it with the Android SDK, without Gradle.
- `pc` has the screen and video senders, `extension` is the browser extension.
- The messages are described in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Credits

CastBox360 is made by [underplayer100](https://github.com/underplayer100), written with the help of [Claude Code](https://claude.com/claude-code). It would not exist without the work of these people:

- **The base of the Xbox program**: [Butterscotch 360 Refresh Hotfix](https://github.com/David2dev-svg/butterscotch-360-refresh-hotfix) by David2dev-svg, and the projects it comes from ([flaf1x](https://github.com/flaf1x/Butterscotch360-Refresh), [ceilingtilefan](https://github.com/ceilingtilefan/Butterscotch-360), [ButterscotchRunner](https://github.com/ButterscotchRunner/Butterscotch)).
- **Running homebrew**: [BadUpdate](https://github.com/grimdoomer/Xbox360BadUpdate) by grimdoomer, the exploit this project was developed with.
- **Knowing the processor**: the [Xenia](https://github.com/xenia-project/xenia) emulator, whose source code shows which vector instructions the console has.
- **The JPEG decoder**: its first version used the inverse DCT of [stb_image](https://github.com/nothings/stb) by Sean Barrett (public domain). The current one uses the fast DCT of Arai, Agui and Nakajima (AAN).
- **H.264 on the console**: [GPU Player 360](https://github.com/HG-ERIK/gpu-player-360) and [FFmpeg for Xbox 360 with GPU support](https://github.com/HG-ERIK/ffmpeg-xbox360-gpu) by HG-ERIK. All the H.264 decoding is that work, based on [FFmpeg](https://ffmpeg.org). Thank you!
- **Tools**: [Zig](https://ziglang.org) compiles the C code for the console, the phone and the browser. The PC tools use [OpenCV](https://opencv.org), [NumPy](https://numpy.org) and [PyAV](https://github.com/PyAV-Org/PyAV).

YouTube, Twitch, Xbox and the other names belong to their owners. This project is not affiliated with them.

## License

The code in this repository is under the [MIT license](LICENSE). The programs that `build.py` downloads are not part of it and keep their own licenses: Butterscotch 360 (MPL-2.0) and GPU Player 360 (GPL-3.0). The Xbox files it builds contain these programs and follow their licenses: the texts and the links to the source code are in [xbox/licenses](xbox/licenses), and in each download.
