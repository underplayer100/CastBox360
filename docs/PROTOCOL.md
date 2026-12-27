# Protocol

The console listens on TCP port **7360**. All numbers are 32-bit big-endian. The same port accepts:

- **HTTP**: any plain request returns a small JSON status (`cast` is the version, 3 or more has the speed test, 4 or more accepts 1080p and `VOIE` on WebSockets, 5 accepts messages cut in pieces). Used to find the console.
- **WebSocket**: used by the browser extension. The messages below are sent as binary data.
- **Raw TCP**: the messages below, directly.

Only one sender at a time.

## Messages to the console

| Tag | Content | Meaning |
| --- | --- | --- |
| `CAS2` | width, height, timestamp, 12 sizes, then the JPEG strips | one frame, in 12 strips of 64 lines (96 lines in 1080p). Size 0 means the strip did not change |
| `CAS4` | same | one frame in 4 strips of 192 lines, or 288 in 1080p (the 8 other sizes are 0) |
| `SONS` | size, samples | sound, 48 kHz stereo, 16-bit big-endian. At most 65536 bytes |
| `DELA` | milliseconds (40 to 8000) | live mode: buffer kept between capture and display |
| `FILM` | milliseconds (40 to 8000) | movie mode: everything is sent ahead, the clock starts at the first frame |
| `VOIE` | count (1 to 8) | open count - 1 more connections of the same kind, wait for answer 9, then send whole messages on each one in turn. On WebSockets (version 5) a message may also be cut in several WebSocket messages, each one on the next connection |
| `TEST` | size (up to 4 MB), bytes | speed test: the console drops the bytes, then answers |

Frames must be 1280x720 or 1920x1080, baseline JPEG, 4:2:0, at most 1 MB. Timestamps count 12176.5 units per second (the console time base divided by 4096) and may wrap.

## Answers: one byte

| Byte | Meaning |
| --- | --- |
| 1 | frame received |
| 2 | frame received, but an earlier one could not be read |
| 3 | frame received, but the console is late: send less |
| 8 | end of a `TEST` |
| 9 | the parallel connections are ready |

## Why several connections

The console never lets more than 64 KB wait on one connection. When the network has some delay, that limits the speed, and several connections in turn can go faster. Cutting the frames in pieces of 16 KB keeps all of them busy. Avoid many small messages: send the sound in blocks of 20 ms or more.

The status is not available during a cast. Just after one, `decode_ticks / decoded` gives the time spent on each frame, in the same units as the timestamps.
