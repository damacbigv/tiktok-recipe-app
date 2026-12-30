package com.damacbigv.tiktokrecipestudio;

import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.FutureCallback;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.genai.common.DownloadCallback;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.common.GenAiException;
import com.google.mlkit.genai.prompt.Candidate;
import com.google.mlkit.genai.prompt.CountTokensResponse;
import com.google.mlkit.genai.prompt.Feature;
import com.google.mlkit.genai.prompt.GenerateContentRequest;
import com.google.mlkit.genai.prompt.GenerateContentResponse;
import com.google.mlkit.genai.prompt.Generation;
import com.google.mlkit.genai.prompt.GenerativeModel;
import com.google.mlkit.genai.prompt.SystemInstruction;
import com.google.mlkit.genai.prompt.TextPart;
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Capacitor bridge for on-device Gemini Nano via Android AICore and the
 * ML Kit GenAI Prompt API (com.google.mlkit:genai-prompt).
 *
 * Requires Android 8.0+ (API 26) and a device with a supported AICore / Gemini Nano build.
 * Zero cloud calls, zero API keys, and all inference stays locally on-device.
 */
@CapacitorPlugin(name = "GeminiNano")
public class GeminiNanoPlugin extends Plugin {
    private static final String TAG = "GeminiNanoPlugin";
    private static final String EVENT_DOWNLOAD_PROGRESS = "downloadProgress";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Object modelLock = new Object();
    private final AtomicBoolean isDownloading = new AtomicBoolean(false);

    private GenerativeModel generativeModel = null;
    private GenerativeModelFutures modelFutures = null;

    private GenerativeModelFutures getClientFutures() {
        synchronized (modelLock) {
            if (modelFutures == null) {
                generativeModel = Generation.INSTANCE.getClient();
                modelFutures = GenerativeModelFutures.from(generativeModel);
            }
            return modelFutures;
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        synchronized (modelLock) {
            if (generativeModel != null) {
                try {
                    generativeModel.close();
                } catch (Exception e) {
                    Log.w(TAG, "Error closing GenerativeModel", e);
                }
                generativeModel = null;
                modelFutures = null;
            }
        }
        executor.shutdownNow();
    }

    private String mapStatusName(int status) {
        switch (status) {
            case FeatureStatus.AVAILABLE:
                return "available";
            case FeatureStatus.DOWNLOADABLE:
                return "downloadable";
            case FeatureStatus.DOWNLOADING:
                return "downloading";
            case FeatureStatus.UNAVAILABLE:
            default:
                return "unavailable";
        }
    }

    private String defaultStatusMessage(int status, String baseModelName) {
        String deviceInfo = Build.MANUFACTURER + " " + Build.MODEL + " (API " + Build.VERSION.SDK_INT + ")";
        switch (status) {
            case FeatureStatus.AVAILABLE:
                return baseModelName != null && !baseModelName.isEmpty()
                    ? "On-device Gemini Nano is ready (" + baseModelName + ")."
                    : "On-device Gemini Nano is ready via AICore.";
            case FeatureStatus.DOWNLOADABLE:
                return "Gemini Nano is supported on " + deviceInfo + " and can be downloaded via AICore.";
            case FeatureStatus.DOWNLOADING:
                return "Gemini Nano is currently downloading via Android AICore…";
            case FeatureStatus.UNAVAILABLE:
            default:
                return "Gemini Nano Prompt API is unavailable on " + deviceInfo + ". "
                    + "Ensure Android AICore is updated, the bootloader is locked, and the device is supported by ML Kit GenAI Prompt API "
                    + "(officially listed for Pixel 9/10/11 series; Pixel 8 Pro may report unavailable on current AICore builds).";
        }
    }

    private GenAiException unwrapGenAiException(Throwable t) {
        Throwable cur = t;
        while (cur != null) {
            if (cur instanceof GenAiException) {
                return (GenAiException) cur;
            }
            cur = cur.getCause();
        }
        return null;
    }

    private String describeError(Throwable t) {
        GenAiException gae = unwrapGenAiException(t);
        if (gae == null) {
            String msg = t.getMessage();
            return (msg != null && !msg.trim().isEmpty()) ? msg.trim() : t.getClass().getSimpleName();
        }
        int code = gae.getErrorCode();
        String base = gae.getMessage() != null ? gae.getMessage() : "";
        switch (code) {
            case GenAiException.ErrorCode.AICORE_INCOMPATIBLE:
                return "AICore is not installed or needs an update via Google Play / System Services. (" + base + ")";
            case GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE:
                return "Android system version is too old for AICore Gemini Nano. (" + base + ")";
            case GenAiException.ErrorCode.NOT_AVAILABLE:
                return "Gemini Nano is not available on this device/AICore configuration. On Pixel 8 Pro, ML Kit Prompt API may report unavailable if AICore does not serve nano-v2/v3 to third-party apps. (" + base + ")";
            case GenAiException.ErrorCode.NOT_SUPPORTED:
                return "This Gemini Nano capability is not supported on this device. (" + base + ")";
            case GenAiException.ErrorCode.NOT_ENOUGH_DISK_SPACE:
                return "Not enough free storage to download Gemini Nano. (" + base + ")";
            case GenAiException.ErrorCode.BUSY:
                return "AICore is temporarily busy (rate limit or concurrent request). Please wait a moment and retry. (" + base + ")";
            case GenAiException.ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED:
                return "On-device AI battery quota exceeded. Please try again later or enable 'Bypass quota limits' in AICore Developer Preview. (" + base + ")";
            case GenAiException.ErrorCode.BACKGROUND_USE_BLOCKED:
                return "AICore blocks inference while the app is in the background. Keep the app open while extracting. (" + base + ")";
            case GenAiException.ErrorCode.REQUEST_TOO_LARGE:
                return "Transcript is too long for Gemini Nano's on-device context window. Try shortening the transcript. (" + base + ")";
            case GenAiException.ErrorCode.REQUEST_TOO_SMALL:
                return "Input text is too short for Gemini Nano to process. (" + base + ")";
            case GenAiException.ErrorCode.RESPONSE_GENERATION_ERROR:
            case GenAiException.ErrorCode.RESPONSE_PROCESSING_ERROR:
                return "Gemini Nano could not generate a response for this input (safety/policy check). (" + base + ")";
            default:
                return "AICore error (" + code + "): " + base;
        }
    }

    private JSObject buildStatusObject(GenerativeModelFutures futures) throws Exception {
        int status = futures.checkStatus().get();
        String statusName = mapStatusName(status);
        String baseModelName = "";
        int tokenLimit = 0;
        JSArray featuresArr = new JSArray();

        if (status == FeatureStatus.AVAILABLE || status == FeatureStatus.DOWNLOADABLE || status == FeatureStatus.DOWNLOADING) {
            try {
                String name = futures.getBaseModelName().get();
                if (name != null) baseModelName = name;
            } catch (Exception e) {
                Log.d(TAG, "getBaseModelName skipped: " + e.getMessage());
            }
        }

        if (status == FeatureStatus.AVAILABLE) {
            try {
                Integer limit = futures.getTokenLimit().get();
                if (limit != null) tokenLimit = limit;
            } catch (Exception e) {
                Log.d(TAG, "getTokenLimit skipped: " + e.getMessage());
            }
            try {
                List<Integer> features = futures.getAvailableFeatures().get();
                if (features != null) {
                    for (Integer f : features) {
                        featuresArr.put(f);
                    }
                }
            } catch (Exception e) {
                Log.d(TAG, "getAvailableFeatures skipped: " + e.getMessage());
            }
        }

        JSObject res = new JSObject();
        res.put("status", statusName);
        res.put("statusCode", status);
        res.put("baseModelName", baseModelName);
        res.put("tokenLimit", tokenLimit);
        res.put("availableFeatures", featuresArr);
        res.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
        res.put("androidApi", Build.VERSION.SDK_INT);
        res.put("message", defaultStatusMessage(status, baseModelName));
        return res;
    }

    @PluginMethod
    public void checkStatus(PluginCall call) {
        executor.execute(() -> {
            try {
                GenerativeModelFutures futures = getClientFutures();
                JSObject res = buildStatusObject(futures);
                call.resolve(res);
            } catch (Throwable t) {
                Throwable cause = (t instanceof ExecutionException && t.getCause() != null) ? t.getCause() : t;
                GenAiException gae = unwrapGenAiException(cause);
                JSObject res = new JSObject();
                res.put("status", "unavailable");
                res.put("statusCode", FeatureStatus.UNAVAILABLE);
                res.put("baseModelName", "");
                res.put("tokenLimit", 0);
                res.put("availableFeatures", new JSArray());
                res.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
                res.put("androidApi", Build.VERSION.SDK_INT);
                res.put("message", describeError(cause));
                if (gae != null) {
                    res.put("errorCode", gae.getErrorCode());
                    Duration retry = gae.getRetryDelay();
                    if (retry != null) {
                        res.put("retryDelayMs", retry.toMillis());
                    }
                }
                Log.w(TAG, "checkStatus failed", cause);
                call.resolve(res);
            }
        });
    }

    @PluginMethod
    public void downloadModel(PluginCall call) {
        if (!isDownloading.compareAndSet(false, true)) {
            JSObject res = new JSObject();
            res.put("status", "downloading");
            res.put("message", "Model download is already in progress.");
            call.resolve(res);
            return;
        }

        executor.execute(() -> {
            try {
                GenerativeModelFutures futures = getClientFutures();
                int currentStatus = futures.checkStatus().get();
                if (currentStatus == FeatureStatus.AVAILABLE) {
                    isDownloading.set(false);
                    call.resolve(buildStatusObject(futures));
                    return;
                }
                if (currentStatus == FeatureStatus.UNAVAILABLE) {
                    isDownloading.set(false);
                    call.reject(defaultStatusMessage(FeatureStatus.UNAVAILABLE, ""));
                    return;
                }

                final long[] expectedBytes = new long[]{0L};
                DownloadCallback callback = new DownloadCallback() {
                    @Override
                    public void onDownloadStarted(long bytesToDownload) {
                        expectedBytes[0] = bytesToDownload;
                        JSObject event = new JSObject();
                        event.put("state", "started");
                        event.put("bytesToDownload", bytesToDownload);
                        event.put("totalBytesDownloaded", 0L);
                        notifyListeners(EVENT_DOWNLOAD_PROGRESS, event);
                    }

                    @Override
                    public void onDownloadProgress(long totalBytesDownloaded) {
                        JSObject event = new JSObject();
                        event.put("state", "progress");
                        event.put("bytesToDownload", expectedBytes[0]);
                        event.put("totalBytesDownloaded", totalBytesDownloaded);
                        notifyListeners(EVENT_DOWNLOAD_PROGRESS, event);
                    }

                    @Override
                    public void onDownloadCompleted() {
                        JSObject event = new JSObject();
                        event.put("state", "completed");
                        event.put("bytesToDownload", expectedBytes[0]);
                        event.put("totalBytesDownloaded", expectedBytes[0]);
                        notifyListeners(EVENT_DOWNLOAD_PROGRESS, event);
                    }

                    @Override
                    public void onDownloadFailed(@NonNull GenAiException e) {
                        JSObject event = new JSObject();
                        event.put("state", "failed");
                        event.put("errorCode", e.getErrorCode());
                        event.put("message", describeError(e));
                        notifyListeners(EVENT_DOWNLOAD_PROGRESS, event);
                    }
                };

                ListenableFuture<Void> downloadFuture = futures.download(callback);
                Futures.addCallback(downloadFuture, new FutureCallback<Void>() {
                    @Override
                    public void onSuccess(Void result) {
                        isDownloading.set(false);
                        executor.execute(() -> {
                            try {
                                call.resolve(buildStatusObject(futures));
                            } catch (Exception e) {
                                JSObject res = new JSObject();
                                res.put("status", "available");
                                res.put("message", "Gemini Nano download completed.");
                                call.resolve(res);
                            }
                        });
                    }

                    @Override
                    public void onFailure(@NonNull Throwable t) {
                        isDownloading.set(false);
                        call.reject(describeError(t));
                    }
                }, executor);
            } catch (Throwable t) {
                isDownloading.set(false);
                Throwable cause = (t instanceof ExecutionException && t.getCause() != null) ? t.getCause() : t;
                call.reject(describeError(cause));
            }
        });
    }

    @PluginMethod
    public void warmup(PluginCall call) {
        executor.execute(() -> {
            try {
                GenerativeModelFutures futures = getClientFutures();
                int status = futures.checkStatus().get();
                if (status != FeatureStatus.AVAILABLE) {
                    call.reject(defaultStatusMessage(status, ""));
                    return;
                }
                futures.warmup().get();
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Throwable t) {
                Throwable cause = (t instanceof ExecutionException && t.getCause() != null) ? t.getCause() : t;
                call.reject(describeError(cause));
            }
        });
    }

    @PluginMethod
    public void generateContent(PluginCall call) {
        String prompt = call.getString("prompt", "");
        if (prompt == null || prompt.trim().isEmpty()) {
            call.reject("Prompt is empty.");
            return;
        }
        String systemInstructionText = call.getString("systemInstruction", "");
        Double tempOpt = call.getDouble("temperature");
        Integer topKOpt = call.getInt("topK");
        Integer maxTokensOpt = call.getInt("maxOutputTokens");

        executor.execute(() -> {
            try {
                GenerativeModelFutures futures = getClientFutures();
                int status = futures.checkStatus().get();
                if (status != FeatureStatus.AVAILABLE) {
                    call.reject(defaultStatusMessage(status, ""));
                    return;
                }

                String baseModelName = "";
                try {
                    String n = futures.getBaseModelName().get();
                    if (n != null) baseModelName = n;
                } catch (Exception ignored) {
                    // optional metadata
                }

                boolean supportsSystemInstruction = false;
                try {
                    List<Integer> features = futures.getAvailableFeatures().get();
                    if (features != null && features.contains(Feature.SYSTEM_PROMPT)) {
                        supportsSystemInstruction = true;
                    }
                } catch (Exception ignored) {
                    // fall back to prefixing in user prompt
                }

                GenerateContentRequest.Builder builder;
                String trimmedSystem = systemInstructionText == null ? "" : systemInstructionText.trim();
                if (!trimmedSystem.isEmpty() && supportsSystemInstruction) {
                    builder = new GenerateContentRequest.Builder(
                        new SystemInstruction(trimmedSystem),
                        new TextPart(prompt.trim())
                    );
                } else if (!trimmedSystem.isEmpty()) {
                    builder = new GenerateContentRequest.Builder(
                        new TextPart(trimmedSystem + "\n\n" + prompt.trim())
                    );
                } else {
                    builder = new GenerateContentRequest.Builder(new TextPart(prompt.trim()));
                }

                if (tempOpt != null) {
                    builder.setTemperature(tempOpt.floatValue());
                }
                if (topKOpt != null && topKOpt > 0) {
                    builder.setTopK(topKOpt);
                }
                if (maxTokensOpt != null && maxTokensOpt > 0) {
                    builder.setMaxOutputTokens(maxTokensOpt);
                }

                GenerateContentRequest request = builder.build();

                int inputTokens = 0;
                int tokenLimit = 0;
                try {
                    tokenLimit = futures.getTokenLimit().get();
                    CountTokensResponse countRes = futures.countTokens(request).get();
                    if (countRes != null) {
                        inputTokens = countRes.getTotalTokens();
                    }
                } catch (Exception e) {
                    Log.d(TAG, "countTokens/getTokenLimit skipped: " + e.getMessage());
                }

                if (tokenLimit > 0 && inputTokens > tokenLimit) {
                    call.reject("Prompt (" + inputTokens + " tokens) exceeds on-device Gemini Nano limit (" + tokenLimit + " tokens). Shorten the transcript and try again.");
                    return;
                }

                GenerateContentResponse response = futures.generateContent(request).get();
                List<Candidate> candidates = response != null ? response.getCandidates() : null;
                if (candidates == null || candidates.isEmpty()) {
                    call.reject("Gemini Nano returned no candidates.");
                    return;
                }
                String text = candidates.get(0).getText();
                if (text == null || text.trim().isEmpty()) {
                    call.reject("Gemini Nano returned an empty response.");
                    return;
                }

                JSObject res = new JSObject();
                res.put("text", text.trim());
                res.put("baseModelName", baseModelName);
                res.put("inputTokens", inputTokens);
                res.put("tokenLimit", tokenLimit);
                call.resolve(res);
            } catch (Throwable t) {
                Throwable cause = (t instanceof ExecutionException && t.getCause() != null) ? t.getCause() : t;
                Log.w(TAG, "generateContent failed", cause);
                call.reject(describeError(cause));
            }
        });
    }
}
