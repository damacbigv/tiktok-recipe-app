# Keep Capacitor plugins and JavascriptInterface classes under R8 minify
-keep class com.getcapacitor.** { *; }
-keep class com.damacbigv.tiktokrecipestudio.SecureVaultPlugin { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
}
-keepattributes *Annotation*
