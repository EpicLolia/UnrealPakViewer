using System.IO;
using UnrealBuildTool;

public class PakViewerWeb : ModuleRules
{
    public PakViewerWeb(ReadOnlyTargetRules Target) : base(Target)
    {
        PrivateDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Json", "PakAnalyzer", "PakFile", "AssetRegistry", "Projects", "ApplicationCore" });
        PrivateIncludePathModuleNames.Add("Launch");
        PrivateIncludePaths.Add(Path.Combine(EngineDirectory, "Source/Runtime/Core/Internal"));
        var Sdk = System.Environment.GetEnvironmentVariable("WASM_EMSDK_ROOT") ?? System.Environment.GetEnvironmentVariable("EMSDK");
        if (!string.IsNullOrEmpty(Sdk))
            PublicSystemIncludePaths.Add(Path.Combine(Sdk, "upstream/emscripten/system/lib/wasmfs"));
    }
}
