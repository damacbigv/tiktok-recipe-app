# Keep Capacitor plugins and JavascriptInterface classes under R8 minify
-keep class com.getcapacitor.** { *; }
-keep class com.damacbigv.tiktokrecipestudio.SecureVaultPlugin { *; }
-keep class com.damacbigv.tiktokrecipestudio.GeminiNanoPlugin { *; }
-keep class com.damacbigv.tiktokrecipestudio.LocalGemmaPlugin { *; }
-keep interface com.damacbigv.tiktokrecipestudio.LocalGemmaRuntime { *; }
-keep class com.damacbigv.tiktokrecipestudio.localgemma.LiteRtLocalGemmaEngine { *; }
-keep class com.damacbigv.tiktokrecipestudio.TikTokExtractorPlugin { *; }
-keep class com.damacbigv.tiktokrecipestudio.PdfPrintPlugin { *; }
-keep class com.google.ai.edge.litertlm.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
}
-keepattributes *Annotation*
