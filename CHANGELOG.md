# Changelog

## 4.2

**New**

- **H.264**: the PC or the phone compresses the video with its own video chip, and the graphics chip of the Xbox decodes it. The picture is finer, and a 1080p cast needs about 1 MB/s instead of 3.
- You choose the **encoding** in the extension, in the Android app and when you cast the PC screen: **Automatic**, **H.264** or **JPEG**. Automatic uses H.264 for a video, and JPEG for a tab, a phone or a PC screen because it arrives sooner.
- Up to **60 fps** in 720p with H.264, when the video or the app has them. 1080p stays at 30 fps: the console cannot decode more.
- The PC screen can be sent in 1080p, with H.264.

**Good to know**

- H.264 needs the new Xbox program: run `Install.bat` again and copy the whole `xbox\CastBox360` folder to your drive. Without it, everything still works in JPEG.
- The console takes about 3 seconds to switch to its H.264 decoder, and goes back by itself at the end.

**Install**

- **Phone**: download `CastBox360.apk` below and open it.
- **Browser**: extract `CastBox360-extension.zip`, then load the folder as an unpacked extension.
- **Xbox**: see the [README](https://github.com/underplayer100/CastBox360#install).

## 4.1

**New**

- **Android app**: cast the whole phone, or just one video. In YouTube, Twitch or a browser, press **Share**, then **CastBox360**: only the video goes to the TV and the phone stays free. Videos stored on the phone work too.
- **1080p** for the browser extension and for video files.
- The extension, the app and the PC tools tell you when a new version is out.
- The app has a pause button, 10-second jumps and a box to show or hide the subtitles.
- The installer and the PC tools are in French on a French Windows, in English everywhere else, like the app and the extension.

**Better**

- The console decodes pictures about 4 times faster: 11 ms for a 1080p frame.
- The extension uses the network much better, keeps adapting during the whole cast, and goes back to 720p by itself if 1080p is too heavy.
- 720p is enlarged with a sharper filter on 1080p TVs.

**Install**

- **Phone**: download `CastBox360.apk` below and open it. Then follow the [phone guide](https://github.com/underplayer100/CastBox360#android-phone).
- **Browser**: extract `CastBox360-extension.zip`, then load the folder as an unpacked extension.
- **Xbox**: the console program must be built once on a Windows PC with `Install.bat`, see the [README](https://github.com/underplayer100/CastBox360#install). If you already have CastBox360 on your console, run it again to update: the new speed comes from there.
