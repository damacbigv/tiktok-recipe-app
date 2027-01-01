package com.damacbigv.tiktokrecipestudio;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native standalone TikTok resolver + streaming downloader + Gemini Files API uploader.
 * Runs off the WebView thread with no browser CORS limits, and always deletes temporary
 * MP4 files in a `finally` block when storagePolicy is `auto_delete`.
 */
@CapacitorPlugin(name = "TikTokExtractor")
public class TikTokExtractorPlugin extends Plugin {
    private static final String TAG = "TikTokExtractor";
    private static final String USER_AGENT =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final String GEMINI_BASE = "https://generativelanguage.googleapis.com";
    private static final Pattern UNIVERSAL_DATA_RE = Pattern.compile(
        "<script[^>]*id=\"__UNIVERSAL_DATA_FOR_REHYDRATION__\"[^>]*>(.*?)</script>",
        Pattern.DOTALL
    );
    private static final Pattern VIDEO_ID_RE = Pattern.compile("/(?:video|photo)/(\\d{5,30})");
    private static final List<String> FALLBACK_MODELS = Arrays.asList(
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.6-flash",
        "gemini-3.8-flash"
    );

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private static class ResolvedTikTok {
        String videoId = "";
        String canonicalUrl = "";
        String title = "";
        String uploader = "";
        int durationSeconds = 0;
        String playAddr = "";
        String coverUrl = "";
    }

    static class DownloadedTikTok {
        final File videoFile;
        final String videoId;
        final String canonicalUrl;
        final String title;
        final String uploader;
        final int durationSeconds;
        final String thumbnailDataUrl;

        DownloadedTikTok(
            File videoFile,
            String videoId,
            String canonicalUrl,
            String title,
            String uploader,
            int durationSeconds,
            String thumbnailDataUrl
        ) {
            this.videoFile = videoFile;
            this.videoId = videoId;
            this.canonicalUrl = canonicalUrl;
            this.title = title;
            this.uploader = uploader;
            this.durationSeconds = durationSeconds;
            this.thumbnailDataUrl = thumbnailDataUrl;
        }
    }

    static DownloadedTikTok fetchForLocalProcessing(android.content.Context context, String url) throws Exception {
        CookieManager cm = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
        ResolvedTikTok info = resolvePageStatic(url.trim(), cm);
        if (info.playAddr == null || info.playAddr.isEmpty()) {
            throw new Exception("Could not extract playable video stream from TikTok page.");
        }
        File tempVideo = downloadToTempCacheStatic(context, info.playAddr, info.videoId, cm);
        String thumbDataUrl = fetchThumbnailDataUrlStatic(info.coverUrl, cm);
        return new DownloadedTikTok(
            tempVideo,
            info.videoId,
            info.canonicalUrl,
            info.title,
            info.uploader,
            info.durationSeconds,
            thumbDataUrl
        );
    }

    private ResolvedTikTok resolvePage(String startUrl, CookieManager cookieManager) throws Exception {
        return resolvePageStatic(startUrl, cookieManager);
    }

    private static ResolvedTikTok resolvePageStatic(String startUrl, CookieManager cookieManager) throws Exception {
        CookieHandler prev = CookieHandler.getDefault();
        CookieHandler.setDefault(cookieManager);
        try {
            HttpURLConnection conn = null;
            String currentUrl = startUrl;
            for (int hops = 0; hops < 8; hops++) {
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("User-Agent", USER_AGENT);
                conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) break;
                    currentUrl = new URL(new URL(currentUrl), loc).toString();
                    continue;
                }
                break;
            }
            if (conn == null) throw new Exception("Could not open TikTok URL.");
            String html = readStreamToStringStatic(conn.getInputStream());
            conn.disconnect();

            ResolvedTikTok info = new ResolvedTikTok();
            info.canonicalUrl = currentUrl.split("\\?")[0];
            Matcher idMatch = VIDEO_ID_RE.matcher(currentUrl);
            if (idMatch.find()) {
                info.videoId = idMatch.group(1);
            }

            Matcher dataMatch = UNIVERSAL_DATA_RE.matcher(html);
            if (!dataMatch.find()) {
                throw new Exception("TikTok page did not include video metadata. Try again or paste the transcript manually.");
            }
            JSONObject root = new JSONObject(dataMatch.group(1));
            JSONObject scope = root.optJSONObject("__DEFAULT_SCOPE__");
            if (scope == null) throw new Exception("Missing TikTok video scope.");
            JSONObject detail = scope.optJSONObject("webapp.video-detail");
            if (detail == null) throw new Exception("Could not read TikTok video details (video may be private or region-locked).");
            JSONObject item = detail.optJSONObject("itemInfo") != null
                ? detail.getJSONObject("itemInfo").optJSONObject("itemStruct")
                : null;
            if (item == null) throw new Exception("Video details unavailable. Try a public TikTok link or Companion Backend.");

            if (info.videoId.isEmpty()) {
                info.videoId = item.optString("id", "");
            }
            info.title = item.optString("desc", "").trim();
            JSONObject author = item.optJSONObject("author");
            if (author != null) {
                info.uploader = author.optString("uniqueId", author.optString("nickname", "")).trim();
            }
            JSONObject video = item.optJSONObject("video");
            if (video != null) {
                info.durationSeconds = video.optInt("duration", 0);
                info.playAddr = video.optString("playAddr", "");
                if (info.playAddr.isEmpty()) {
                    info.playAddr = video.optString("downloadAddr", "");
                }
                info.coverUrl = video.optString("cover", "");
            }
            return info;
        } finally {
            CookieHandler.setDefault(prev);
        }
    }

    private File downloadToTempCache(String mediaUrl, String videoId, CookieManager cookieManager) throws Exception {
        return downloadToTempCacheStatic(getContext(), mediaUrl, videoId, cookieManager);
    }

    private static File downloadToTempCacheStatic(android.content.Context context, String mediaUrl, String videoId, CookieManager cookieManager) throws Exception {
        CookieHandler prev = CookieHandler.getDefault();
        CookieHandler.setDefault(cookieManager);
        File tempDir = new File(context.getCacheDir(), "trs_temp_media");
        if (!tempDir.exists()) tempDir.mkdirs();
        File outFile = new File(tempDir, (videoId.isEmpty() ? "video" : videoId) + "-" + System.currentTimeMillis() + ".mp4");
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(mediaUrl).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Referer", "https://www.tiktok.com/");
            int code = conn.getResponseCode();
            if (code >= 400) {
                throw new Exception("TikTok media stream returned HTTP " + code);
            }
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 OutputStream out = new FileOutputStream(outFile)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            }
            if (outFile.length() < 1024) {
                throw new Exception("Downloaded media stream was unexpectedly empty.");
            }
            return outFile;
        } catch (Exception e) {
            if (outFile.exists()) outFile.delete();
            throw e;
        } finally {
            if (conn != null) conn.disconnect();
            CookieHandler.setDefault(prev);
        }
    }

    private JSONObject uploadToGeminiFiles(File videoFile, String apiKey) throws Exception {
        long numBytes = videoFile.length();
        // Step 1: Start resumable upload session
        URL startUrl = new URL(GEMINI_BASE + "/upload/v1beta/files");
        HttpURLConnection startConn = (HttpURLConnection) startUrl.openConnection();
        startConn.setRequestMethod("POST");
        startConn.setDoOutput(true);
        startConn.setConnectTimeout(20000);
        startConn.setReadTimeout(30000);
        startConn.setRequestProperty("x-goog-api-key", apiKey);
        startConn.setRequestProperty("X-Goog-Upload-Protocol", "resumable");
        startConn.setRequestProperty("X-Goog-Upload-Command", "start");
        startConn.setRequestProperty("X-Goog-Upload-Header-Content-Length", String.valueOf(numBytes));
        startConn.setRequestProperty("X-Goog-Upload-Header-Content-Type", "video/mp4");
        startConn.setRequestProperty("Content-Type", "application/json");
        byte[] metaBody = "{\"file\":{\"display_name\":\"tiktok_recipe.mp4\"}}".getBytes(StandardCharsets.UTF_8);
        startConn.getOutputStream().write(metaBody);

        int startCode = startConn.getResponseCode();
        if (startCode >= 400) {
            String err = readStreamToString(startConn.getErrorStream());
            startConn.disconnect();
            throw new Exception("Gemini upload init failed (" + startCode + "): " + err);
        }
        String uploadUrl = startConn.getHeaderField("X-Goog-Upload-URL");
        startConn.disconnect();
        if (uploadUrl == null || uploadUrl.isEmpty()) {
            throw new Exception("Gemini did not return a resumable upload URL.");
        }

        // Step 2: Stream file bytes directly from cache to Gemini
        HttpURLConnection putConn = (HttpURLConnection) new URL(uploadUrl).openConnection();
        putConn.setRequestMethod("POST");
        putConn.setDoOutput(true);
        putConn.setFixedLengthStreamingMode(numBytes);
        putConn.setConnectTimeout(20000);
        putConn.setReadTimeout(120000);
        putConn.setRequestProperty("Content-Length", String.valueOf(numBytes));
        putConn.setRequestProperty("X-Goog-Upload-Offset", "0");
        putConn.setRequestProperty("X-Goog-Upload-Command", "upload, finalize");
        try (InputStream in = new BufferedInputStream(new FileInputStream(videoFile));
             OutputStream out = putConn.getOutputStream()) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        }

        int putCode = putConn.getResponseCode();
        String putBody = readStreamToString(putCode >= 400 ? putConn.getErrorStream() : putConn.getInputStream());
        putConn.disconnect();
        if (putCode >= 400) {
            throw new Exception("Gemini video upload failed (" + putCode + "): " + putBody);
        }

        JSONObject fileObj = new JSONObject(putBody).getJSONObject("file");
        String fileName = fileObj.getString("name");

        // Step 3: Poll until file state is ACTIVE
        long deadline = System.currentTimeMillis() + 180_000L;
        while (System.currentTimeMillis() < deadline) {
            String state = fileObj.optString("state", "");
            if ("ACTIVE".equalsIgnoreCase(state)) {
                return fileObj;
            }
            if ("FAILED".equalsIgnoreCase(state)) {
                throw new Exception("Gemini could not process the uploaded TikTok video.");
            }
            Thread.sleep(2000L);
            HttpURLConnection pollConn = (HttpURLConnection) new URL(GEMINI_BASE + "/v1beta/" + fileName).openConnection();
            pollConn.setRequestProperty("x-goog-api-key", apiKey);
            pollConn.setConnectTimeout(15000);
            pollConn.setReadTimeout(15000);
            int pollCode = pollConn.getResponseCode();
            String pollBody = readStreamToString(pollCode >= 400 ? pollConn.getErrorStream() : pollConn.getInputStream());
            pollConn.disconnect();
            if (pollCode < 400) {
                fileObj = new JSONObject(pollBody);
            }
        }
        throw new Exception("Timed out waiting for Gemini to process the TikTok video.");
    }

    private void deleteGeminiFile(String fileName, String apiKey) {
        if (fileName == null || fileName.isEmpty()) return;
        try {
            HttpURLConnection delConn = (HttpURLConnection) new URL(GEMINI_BASE + "/v1beta/" + fileName).openConnection();
            delConn.setRequestMethod("DELETE");
            delConn.setRequestProperty("x-goog-api-key", apiKey);
            delConn.setConnectTimeout(10000);
            delConn.setReadTimeout(10000);
            delConn.getResponseCode();
            delConn.disconnect();
        } catch (Exception ignored) {
            // Best-effort cleanup
        }
    }

    private boolean isTransient(int code, String body) {
        if (code == 503 || code == 500 || code == 429) return true;
        String lower = (body == null ? "" : body).toLowerCase();
        return lower.contains("unavailable")
            || lower.contains("high demand")
            || lower.contains("overloaded")
            || lower.contains("resource_exhausted")
            || (code == 404 && lower.contains("no longer available"));
    }

    private JSObject generateTranscriptWithRetry(String fileUri, String prompt, String primaryModel, String apiKey) throws Exception {
        List<String> candidates = new ArrayList<>();
        if (primaryModel != null && !primaryModel.trim().isEmpty()) {
            candidates.add(primaryModel.trim());
        }
        for (String m : FALLBACK_MODELS) {
            if (!candidates.contains(m)) candidates.add(m);
        }

        JSONObject reqBody = new JSONObject();
        JSONArray parts = new JSONArray();
        parts.put(new JSONObject().put("fileData", new JSONObject()
            .put("mimeType", "video/mp4")
            .put("fileUri", fileUri)));
        parts.put(new JSONObject().put("text", prompt));
        reqBody.put("contents", new JSONArray().put(new JSONObject().put("parts", parts)));
        reqBody.put("generationConfig", new JSONObject().put("temperature", 0.1));
        byte[] payload = reqBody.toString().getBytes(StandardCharsets.UTF_8);

        Exception lastErr = null;
        for (String model : candidates) {
            for (int attempt = 0; attempt < 2; attempt++) {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(GEMINI_BASE + "/v1beta/models/" + model + ":generateContent").openConnection();
                    conn.setRequestMethod("POST");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(120000);
                    conn.setRequestProperty("x-goog-api-key", apiKey);
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.getOutputStream().write(payload);

                    int code = conn.getResponseCode();
                    String body = readStreamToString(code >= 400 ? conn.getErrorStream() : conn.getInputStream());
                    if (code >= 400) {
                        lastErr = new Exception("Gemini (" + model + ") HTTP " + code + ": " + body);
                        if (!isTransient(code, body)) {
                            throw lastErr;
                        }
                        if (attempt == 0) Thread.sleep(1500L);
                        continue;
                    }
                    JSONObject json = new JSONObject(body);
                    String text = json.getJSONArray("candidates")
                        .getJSONObject(0)
                        .getJSONObject("content")
                        .getJSONArray("parts")
                        .getJSONObject(0)
                        .getString("text")
                        .trim();
                    JSONObject usage = json.optJSONObject("usageMetadata");
                    JSObject res = new JSObject();
                    res.put("transcript", text);
                    res.put("modelUsed", model);
                    res.put("inputTokens", usage != null ? usage.optInt("promptTokenCount", 0) : 0);
                    res.put("outputTokens", usage != null ? usage.optInt("candidatesTokenCount", 0) : 0);
                    return res;
                } catch (Exception e) {
                    lastErr = e;
                    if (e.getMessage() != null && e.getMessage().contains("HTTP 400")) throw e;
                    if (e.getMessage() != null && e.getMessage().contains("HTTP 403")) throw e;
                    if (attempt == 0) Thread.sleep(1500L);
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }
        throw lastErr != null ? lastErr : new Exception("All Gemini models are temporarily unavailable.");
    }

    private String readStreamToString(InputStream stream) throws Exception {
        return readStreamToStringStatic(stream);
    }

    private static String readStreamToStringStatic(InputStream stream) throws Exception {
        if (stream == null) return "";
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            char[] cbuf = new char[4096];
            int n;
            while ((n = reader.read(cbuf)) != -1) {
                baos.write(new String(cbuf, 0, n).getBytes(StandardCharsets.UTF_8));
            }
            return baos.toString("UTF-8");
        }
    }

    @PluginMethod
    public void resolveMetadata(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing TikTok URL.");
            return;
        }
        executor.execute(() -> {
            try {
                CookieManager cm = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
                ResolvedTikTok info = resolvePage(url.trim(), cm);
                JSObject res = new JSObject();
                res.put("videoId", info.videoId);
                res.put("canonicalUrl", info.canonicalUrl);
                res.put("title", info.title);
                res.put("uploader", info.uploader);
                res.put("durationSeconds", info.durationSeconds);
                res.put("hasMediaStream", !info.playAddr.isEmpty());
                call.resolve(res);
            } catch (Exception e) {
                Log.w(TAG, "resolveMetadata failed", e);
                call.reject(e.getMessage() != null ? e.getMessage() : "Could not resolve TikTok URL.");
            }
        });
    }

    private String fetchThumbnailDataUrl(String coverUrl, CookieManager cookieManager) {
        return fetchThumbnailDataUrlStatic(coverUrl, cookieManager);
    }

    private static String fetchThumbnailDataUrlStatic(String coverUrl, CookieManager cookieManager) {
        if (coverUrl == null || coverUrl.trim().isEmpty()) return "";
        CookieHandler prev = CookieHandler.getDefault();
        CookieHandler.setDefault(cookieManager);
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(coverUrl).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Referer", "https://www.tiktok.com/");
            if (conn.getResponseCode() >= 400) return "";
            Bitmap decoded = BitmapFactory.decodeStream(conn.getInputStream());
            if (decoded == null) return "";
            int srcW = decoded.getWidth();
            int srcH = decoded.getHeight();
            if (srcW <= 0 || srcH <= 0) {
                decoded.recycle();
                return "";
            }
            // Keep covers crisp on high-DPI mobile grids & PDF exports without blowing up storage.
            // (IndexedDB replaced localStorage's 5 MB cap in v1.0.10.)
            float scaleW = Math.min(1f, 600f / (float) srcW);
            float scaleH = Math.min(1f, 1080f / (float) srcH);
            float scale = Math.min(scaleW, scaleH);
            int targetW = Math.max(1, Math.round(srcW * scale));
            int targetH = Math.max(1, Math.round(srcH * scale));
            Bitmap scaled = (targetW == srcW && targetH == srcH)
                ? decoded
                : Bitmap.createScaledBitmap(decoded, targetW, targetH, true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 84, out);
            if (scaled != decoded) scaled.recycle();
            decoded.recycle();
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception ignored) {
            return "";
        } finally {
            if (conn != null) conn.disconnect();
            CookieHandler.setDefault(prev);
        }
    }

    @PluginMethod
    public void transcribeTikTokWithGemini(PluginCall call) {
        String url = call.getString("url", "");
        String apiKey = call.getString("apiKey", "");
        String model = call.getString("model", "gemini-3.5-flash-lite");
        String prompt = call.getString("prompt", "Provide a verbatim transcript of this video with timestamps. Do not summarize or paraphrase.");
        String storagePolicy = call.getString("storagePolicy", "auto_delete");

        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing TikTok URL.");
            return;
        }
        if (apiKey == null || apiKey.trim().isEmpty()) {
            call.reject("Missing Gemini API key.");
            return;
        }

        executor.execute(() -> {
            File tempVideo = null;
            String remoteFileName = null;
            try {
                CookieManager cm = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
                ResolvedTikTok info = resolvePage(url.trim(), cm);
                if (info.playAddr == null || info.playAddr.isEmpty()) {
                    throw new Exception("Could not extract playable video stream from TikTok page.");
                }
                tempVideo = downloadToTempCache(info.playAddr, info.videoId, cm);
                String thumbDataUrl = fetchThumbnailDataUrl(info.coverUrl, cm);
                JSONObject fileObj = uploadToGeminiFiles(tempVideo, apiKey.trim());
                remoteFileName = fileObj.optString("name", null);
                String fileUri = fileObj.getString("uri");

                JSObject tr = generateTranscriptWithRetry(fileUri, prompt, model, apiKey.trim());
                tr.put("videoId", info.videoId);
                tr.put("canonicalUrl", info.canonicalUrl);
                tr.put("title", info.title);
                tr.put("uploader", info.uploader);
                tr.put("durationSeconds", info.durationSeconds);
                tr.put("thumbnailDataUrl", thumbDataUrl);
                tr.put("keptLocalTemp", "keep_local".equals(storagePolicy));
                call.resolve(tr);
            } catch (Exception e) {
                Log.w(TAG, "transcribeTikTokWithGemini failed", e);
                call.reject(e.getMessage() != null ? e.getMessage() : "Standalone transcription failed.");
            } finally {
                deleteGeminiFile(remoteFileName, apiKey.trim());
                if (!"keep_local".equals(storagePolicy) && tempVideo != null && tempVideo.exists()) {
                    // Respect Auto-Delete After Processing default policy
                    tempVideo.delete();
                }
            }
        });
    }
}
