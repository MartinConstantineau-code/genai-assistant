# R8 treats references to absent classes as fatal; several mediapipe proto
# classes are optional at runtime (guarded by reflection).
-dontwarn com.google.mediapipe.proto.**
-dontwarn com.google.mediapipe.framework.**

# flutter_gemma's own consumer rules cover keeps for mediapipe/litertlm;
# these are belt-and-braces for the reflection-heavy paths.
-keep class com.google.mediapipe.** { *; }
-keep class com.google.ai.edge.litertlm.** { *; }
