using System.IO;
using UnrealBuildTool;

public class PakViewerWeb : ModuleRules
{
    public PakViewerWeb(ReadOnlyTargetRules Target) : base(Target)
    {
        PrivateDependencyModuleNames.Add("Core");
        PrivateIncludePaths.Add(Path.Combine(EngineDirectory, "Source/Runtime/Core/Internal"));
    }
}
