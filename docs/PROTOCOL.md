# Protocol

The console listens on TCP port **7360**. All numbers are 32-bit big-endian. The same port accepts:

- **HTTP**: any plain request returns a small JSON status (`cast` is the version, 3 or more has the speed test, 4 or more accepts 1080p and `VOIE` on WebSockets, 5 accepts messages cut in pieces, 6 has H.264, 7 can resume an H.264 cast that was cut). `mode` is `jpeg` or `h264`, see the end of this page. Used to find the console.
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
| `H264` | nothing | the console closes the connection and starts its H.264 program (about 3 seconds) |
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

## H.264

The H.264 decoder is a second program, `h264.xex`, on the same port. To use it:

1. Send `H264` to the normal program, then ask for the status until `mode` is `h264`.
2. Connect again (raw TCP or WebSocket) and send `H264`.
3. Send a live **Matroska** file on this single connection, cut as you like: H.264 (`V_MPEG4/ISO/AVC`, up to 1280x720 at 60 fps or 1920x1080 at 30 fps) and 48 kHz stereo 16-bit little-endian sound (`A_PCM/INT/LIT`). Segment of unknown size, one block per cluster.
4. Close the connection: the console goes back to the normal program.

The console follows the clock of the **sound**, so there must always be some, even silent, and the pictures must be stamped with the same clock. Send the first 0.3 to 1 second at once: this is the reserve that hides the dips of the network. There are no answers. The console keeps up to 900 pictures ahead (300 before version 7), so a reserve of 4 seconds is fine for a film.

### Several connections, and resuming (version 7, WebSocket only)

Instead of `H264` in step 2:

1. Choose a session number, 32 bits, not zero. Open 1 to 3 connections. On the first one send `HVID`, the session, then the number of connections. On each of the others send `LANE`, the session, then its rank (1, 2). All the numbers are big-endian.
2. The first connection receives 5 bytes: `9`, then how many bytes of the film the console already has (0 for a new cast, modulo 2^32).
3. Send the film from that byte, one message on each connection in turn, starting with the first. Pieces of 16 KB work well.
   Opening the film takes the console a few seconds, and it reads slowly meanwhile. When it starts to play, the first connection receives 1 byte: `10`. Do not judge the network before that.
4. If the connections are lost, or nothing moves any more, close them with the code 4001 ("I will be back") and start again at step 1 with the **same session**. The TV goes on with its reserve, then keeps its last picture, for 20 seconds after a 4001, or 8 seconds after an accident. So keep the last 10 seconds of the film in memory.

During a cast, the status has `"busy":1`. It is only answered while the console waits for data.

`JPEG` instead of `H264` in step 2 goes back to the normal program. So do 30 seconds without a sender, or 15 seconds without data.

With a WebSocket, the console closes with the code 4000 when someone stops the player with the controller: do not connect again by yourself then. Any other end is an accident.
