# Changelog

## 4.11.1

**Only the browser extension changes.** Keep the Xbox program of 4.9.

- **The picture was too low, cut and blurry on the TV.** Recent versions of Chrome and Edge give a picture bigger than the size they announce, and the extension only sent its top left quarter. It now counts in real pixels.
- **Some sites could move, cut or shrink the video** with their own rules, even while it was cast. The extension now checks every second where the video really is, and puts it back.
- A whole tab in JPEG and 720p asks the browser for a smaller picture: less work for the computer. If you choose 1080p during such a cast, start the cast again to get all its sharpness.

## 4.11

**Only the browser extension changes.** Keep the Xbox program of 4.9.

- **"The video" did nothing on some sites**: an advert or another part of the page that never finished loading, or was stuck, held the extension for ever. Now each part of the page answers by itself, and the ones that do not answer are left out.
- **Several videos on the page?** When one does not stand out, the extension shows a list. Point at a line and its video lights up in the page.
- A video that is still loading is waited for, and players hidden in a closed part of the page are found.
- **No video found**: the whole tab is sent, and the extension says so, instead of stopping there.
- A site that does not give its file to the extension within 12 seconds is cast the usual way.

## 4.10

**Only the browser extension changes.** The Xbox program of 4.9 is needed for the new mode.

- **Direct mode: the computer no longer plays the video.** When the video of the page is a plain MP4 file in H.264, the extension sends the file as it is. Nothing is played, drawn or compressed on the computer, the picture on the TV is exactly the one of the file, and the Xbox keeps up to 900 pictures ahead.
- It is chosen by itself with **The video**. Move in the video of the page, and the TV follows. When you stop, the page goes on from where the TV was.
- YouTube, Netflix, Twitch and most big sites do not give a plain file: they are cast as before. So are files that the console cannot follow (H.265, more than 1080p, 1080p with 60 pictures per second...). To always cast the old way, choose **JPEG** as the encoding.

## 4.9

**The extension and the Xbox program both change.** For the Xbox part, copy the `CastBox360` folder of `CastBox360-xbox.zip` over the old one. The new extension also works with the old Xbox program, but without the points marked (*). The Android app and the PC tools stay the same.

**No more cuts**

- **The picture no longer freezes for 1 or 2 seconds every now and then, and a cast starts faster** (*): the Xbox program wrote a log file on its drive while it opened and played the video. A slow USB drive took up to several seconds for each line. There is no log file any more.
- **Smoother picture** (*): a video has 60 pictures per second and a TV 59.94. Every 17 seconds, the player hesitated and lost about 40 pictures. Now it leaves out a single one.
- **The extension waits until the Xbox says that it plays** (*): a slow start is no longer taken for a slow network.
- **4 seconds ahead**: for a video in H.264, the Xbox now keeps 4 seconds in its memory. When the Wi-Fi stops for a moment, you see nothing. Choose **Live** in the extension if you prefer less delay.
- **A lost connection is taken up where it stopped** (*): the TV goes on with its reserve while the extension connects again, and sends exactly what is missing. Before, the console started its program again.
- **Three connections instead of one** (*), to go faster on a network with some delay.
- **The extension looks after the quality of service**: the sound first, then the smoothness, and last the finesse of the picture. The rate follows what the network really takes, from the first second. When it is late, one picture in two leaves, then one in four, instead of none.
- **A cast that freezes for good starts again by itself**, in JPEG too.
- **1080p that is too heavy** for the computer or the network goes down to 720p. With H.264 it used to lose pictures until the end.

**Lighter**

- **The settings can be changed during the cast**: the video waits a few seconds while the TV gets ready again.
- **New window**, simpler, light or dark like your browser. It asks the console it knows first, instead of the 254 addresses of your network each time.
- 4:3 videos are no longer drawn a second time by the computer.

## 4.8.1

**No PC needed any more to install the Xbox program.** Nothing else changes: if 4.8 already works for you, there is nothing to do.

- **New download, `CastBox360-xbox.zip`**: the Xbox program, ready to copy into the `Apps` folder of your drive, even from a phone. It is built by GitHub from the source code, and it is the same program as in 4.8.
- `Install.bat` still builds it on your PC if you prefer. It now also works when Windows keeps an expired certificate that made the download fail.
- The licenses and the links to the source code of the programs we build on are in the folder `licenses`.

## 4.8

**The extension and the Xbox program both change.** For the Xbox part, run `Install.bat` again and copy the whole `xbox\CastBox360` folder to your drive. The Android app and the PC tools stay the same.

**Fixed**

- **"Just the video" fills the TV**, on YouTube too: sites often put their own size back right after us. It also stays full screen when the site moves the video, replaces it (adverts), changes its shape or loads a new page (next episode).
- **Cuts in the sound when the browser was in the background** (another window in front, or minimized): in our test, up to a third of the sound was missing. It is now read directly from the capture.
- **The cast stopping by itself**: when the video chip of the computer gives up, a new encoder takes over without closing the cast. If the connection is lost, the extension connects again by itself.
- **"The console refuses the connection"**: a silent connection, which browsers open just in case, could block the console for 15 seconds. *(needs the new Xbox program)*
- **Sound that went a little fast, then slow, and higher or lower**: after a hole, the cast caught up by playing 3 % faster. It now takes out tiny pieces of sound instead, so voices and music keep their pitch. The sound of a 44.1 kHz sound card is also converted cleanly.
- The page gets its normal look back when the cast ends on the side of the console.

**Better**

- **YouTube quality**: the extension asks for the size you chose, 720p or 1080p. YouTube often went down to 480p.
- **Less delay**: the console starts sooner when the video is paused at the beginning. On our console, about 1.5 s instead of up to 7 s in 1080p.
- The search looks at the consoles you used before and at your network at the same time.

## 4.3

Only the browser extension changes. The Xbox program, the Android app and the PC tools stay the same: no need to copy anything to the console again.

**Better**

- **Lighter for the computer**: when the video fills the screen, H.264 pictures go straight to the video chip. In our test, a 720p cast at 60 fps used about a third less processor time.
- **Small computers**: when the computer cannot keep up, or has no video chip for H.264, the cast goes down to 30 fps instead of leaving holes. On a computer with 4 threads or fewer, Automatic also uses H.264 for a whole tab.
- **Smoother**: pictures are now spaced on the refresh of the TV. In our test at 60 fps, the console dropped about 4 pictures out of 100 instead of 11.
- **Bad moments are shorter**: after a short stop of the network or of the computer, the quality comes back in a few seconds instead of about a minute.
- **Less delay**: a smaller reserve at the start (0.7 s instead of 1.2 s), and the first picture stays still on the TV until the connection is steady. After a long hole, the cast slowly catches up by playing 3 % faster.

**Fixed**

- When the console could not be reached, the extension showed an unreadable technical message instead of the reason.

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
