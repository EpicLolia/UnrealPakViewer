using UnrealBuildTool;

[SupportedPlatforms("Wasm")]
public class PakViewerWebTarget : TargetRules
{
    public PakViewerWebTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Program;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        LinkType = TargetLinkType.Monolithic;
        LaunchModuleName = "PakViewerWeb";
        bCompileAgainstEngine = false;
        bCompileAgainstCoreUObject = true;
        bCompileAgainstApplicationCore = true;
        bBuildWithEditorOnlyData = false;
        bBuildDeveloperTools = false;
        bCompileICU = false;
        bIsBuildingConsoleApplication = true;
        WasmPlatform.ExtraLinkArgs = "-sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,FS,callMain,ccall";
    }
}
