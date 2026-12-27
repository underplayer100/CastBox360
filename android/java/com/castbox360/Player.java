package com.castbox360;

import android.annotation.SuppressLint;
import android.app.Presentation;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.VideoView;

import java.io.InputStream;
import java.util.Collections;
import java.util.Locale;
import java.util.Scanner;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One video on an invisible screen that only goes to the TV: the phone stays free for something else.
 * Files and direct links use the player of Android, web pages use their own official player.
 */
final class Player extends Presentation {
    private static final Pattern LINK = Pattern.compile("https?://\\S+"),
            YOUTUBE = Pattern.compile("(?:youtu\\.be/|youtube\\.com/(?:watch\\?(?:\\S*&)?v=|shorts/|live/|embed/))([\\w-]{11})"),
            START = Pattern.compile("[?&]t=(\\d+)"),
            CHANNEL = Pattern.compile("^https?://(?:www\\.|m\\.)?twitch\\.tv/(\\w{2,25})/?(?:[?#].*)?$"),
            VOD = Pattern.compile("twitch\\.tv/videos/(\\d+)"),
            DIRECT = Pattern.compile("\\.(?:mp4|m4v|webm|mkv|mov|3gp|m3u8)(?:[?#].*)?$");

    private final CastService cast;
    private final FrameLayout room;
    private WebView web;
    private VideoView video;
    private String script;

    Player(CastService cast, Display display) {
        super(cast, display, android.R.style.Theme_Material_NoActionBar_Fullscreen);
        this.cast = cast;
        room = new FrameLayout(getContext());
        room.setBackgroundColor(Color.BLACK);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(room);
    }

    /** The first link of a shared text, or null. */
    static Uri link(String text) {
        Matcher m = LINK.matcher(text == null ? "" : text);
        return m.find() ? Uri.parse(m.group()) : null;
    }

    void open(Uri source) {
        close();
        String s = source.toString();
        if ("content".equals(source.getScheme()) || DIRECT.matcher(s.toLowerCase(Locale.ROOT)).find())
            file(source);
        else
            page(s);
    }

    private void file(Uri source) {
        video = new VideoView(getContext());
        room.addView(video, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        video.setOnCompletionListener(p -> cast.finish(R.string.video_end));
        video.setOnErrorListener((p, what, extra) -> {
            cast.finish(R.string.bad_video);
            return true;
        });
        video.setVideoURI(source);
        video.start();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void page(String s) {
        if (android.util.Log.isLoggable("CastBox360", android.util.Log.DEBUG)) // adb shell setprop log.tag.CastBox360 DEBUG
            WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(getContext());
        web.setBackgroundColor(Color.BLACK);
        WebSettings o = web.getSettings();
        o.setJavaScriptEnabled(true);
        o.setDomStorageEnabled(true);
        o.setMediaPlaybackRequiresUserGesture(false);
        o.setAllowFileAccess(false);
        o.setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new Page(this));
        room.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        Matcher y = YOUTUBE.matcher(s), t = START.matcher(s), c = CHANNEL.matcher(s), d = VOD.matcher(s);
        if (y.find()) // YouTube asks apps to say who they are with this header
            web.loadUrl("https://www.youtube.com/embed/" + y.group(1) + "?autoplay=1&playsinline=1&rel=0" + (t.find() ? "&start=" + t.group(1) : ""),
                    Collections.singletonMap("Referer", "https://com.castbox360"));
        else if (d.find())
            web.loadUrl("https://m.twitch.tv/videos/" + d.group(1));
        else if (c.find())
            web.loadUrl("https://m.twitch.tv/" + c.group(1));
        else
            web.loadUrl(s);
    }

    private String script() {
        if (script == null)
            try (InputStream in = getContext().getAssets().open("player.js"); Scanner all = new Scanner(in, "UTF-8").useDelimiter("\\A")) {
                script = all.next();
            } catch (java.io.IOException e) {
                script = "";
            }
        return script;
    }

    void toggle() {
        if (web != null)
            web.evaluateJavascript("window.castBox&&castBox.toggle()", null);
        else if (video != null && video.isPlaying())
            video.pause();
        else if (video != null)
            video.start();
    }

    void subtitles() {
        if (web != null)
            web.evaluateJavascript("window.castBox&&castBox.subtitles(" + CastService.subtitles + ")", null);
    }

    void seek(int seconds) {
        if (web != null)
            web.evaluateJavascript("window.castBox&&castBox.seek(" + seconds + ")", null);
        else if (video != null)
            video.seekTo(Math.max(0, video.getCurrentPosition() + seconds * 1000));
    }

    void close() {
        if (web != null) {
            web.loadUrl("about:blank");
            room.removeView(web);
            web.destroy();
            web = null;
        }
        if (video != null) {
            video.stopPlayback();
            room.removeView(video);
            video = null;
        }
    }

    private static final class Page extends WebViewClient {
        private final Player player;

        Page(Player player) {
            this.player = player;
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            v.evaluateJavascript(player.script(), null);
            player.subtitles();
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String scheme = r.getUrl().getScheme();
            return !"https".equals(scheme) && !"http".equals(scheme); // "open in the app" links
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame())
                player.cast.finish(R.string.bad_video);
        }
    }
}
