# Tableside release rules (R8 enabled since 1.3.3 — see build.gradle).
#
# The app is a Capacitor shell: almost everything is the web app, and the
# native surface is the Capacitor bridge, its plugins, and Firebase
# Messaging. Those are reached by reflection, which R8 cannot see, so they
# are kept explicitly below. Everything else is fair game for shrinking
# and obfuscation — that is the point of turning this on (Play's DEX
# warning: obfuscation was 3% with minifyEnabled off).

# Capacitor bridge and core: plugin classes are resolved by name and
# annotation at runtime, and the bridge exposes @JavascriptInterface
# methods to the WebView.
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# The app's own native classes (MainActivity, OrderAlertService and the
# rest of the app package): manifest components and the FCM service
# subclass are instantiated by the framework by name.
-keep class menu.tableside.app.** { *; }

# Firebase Messaging: the service is declared in the manifest (an R8
# entry point), but its message classes cross the reflection boundary
# too; keep the library surface the push plugin builds on.
-keep class com.google.firebase.messaging.** { *; }
-keep class com.google.firebase.** { *; }

# Keep the attributes R8 needs to read annotations (plugin discovery)
# and generics correctly.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
