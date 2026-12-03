#include "RequiredProgramMainCPPInclude.h"
#include "PakAnalyzerModule.h"
#include "CommonDefines.h"
#include "Json.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include <emscripten/emscripten.h>

IMPLEMENT_APPLICATION(PakViewerWeb, "PakViewerWeb");

namespace
{
using FObject = TSharedPtr<FJsonObject>;
using FValues = TArray<TSharedPtr<FJsonValue>>;
TArray<FPakFileEntryPtr> Entries;
FString ErrorMessage;
TMap<FString, FString> GlobalContainerKeys;
bool FolderMode = false;
int32 Extracted = 0;
int32 ExtractErrors = 0;

FObject Object() { return MakeShared<FJsonObject>(); }
void Append(FValues& Values, FObject Value) { Values.Add(MakeShared<FJsonValueObject>(Value)); }
FObject Failure(const FString& Message)
{
    FObject Result = Object();
    Result->SetStringField(TEXT("error"), Message);
    return Result;
}

FValues Packages(const TArray<FPackageInfoPtr>& Infos)
{
    FValues List;
    for (const auto& Info : Infos)
    {
        if (!Info) continue;
        auto Row = Object();
        Row->SetStringField(TEXT("package"), Info->PackageName.ToString());
        Row->SetStringField(TEXT("relation"), Info->ExtraInfo.ToString());
        Append(List, Row);
    }
    return List;
}

FObject Detail(const FPakFileEntry& File)
{
    auto Result = Object();
    const FPakEntry& Entry = File.PakEntry;
    Result->SetStringField(TEXT("path"), File.Path);
    Result->SetStringField(TEXT("class"), File.Class.ToString());
    Result->SetNumberField(TEXT("offset"), Entry.Offset);
    Result->SetNumberField(TEXT("size"), Entry.UncompressedSize);
    Result->SetNumberField(TEXT("compressed"), Entry.Size);
    Result->SetNumberField(TEXT("blockCount"), Entry.CompressionBlocks.Num());
    Result->SetNumberField(TEXT("blockSize"), Entry.CompressionBlockSize);
    Result->SetStringField(TEXT("method"), File.CompressionMethod.ToString());
    Result->SetStringField(TEXT("hash"), BytesToHex(Entry.Hash, sizeof(Entry.Hash)));
    Result->SetBoolField(TEXT("encrypted"), Entry.IsEncrypted());
    if (!File.AssetSummary) return Result;

    const auto& Asset = *File.AssetSummary;
    const auto& S = Asset.PackageSummary;
    auto Summary = Object();
    Summary->SetNumberField(TEXT("headerBytes"), S.TotalHeaderSize);
    Summary->SetNumberField(TEXT("flags"), S.GetPackageFlags());
    Summary->SetBoolField(TEXT("unversioned"), S.bUnversioned);
    Summary->SetNumberField(TEXT("UE4"), S.GetFileVersionUE().FileVersionUE4);
    Summary->SetNumberField(TEXT("UE5"), S.GetFileVersionUE().FileVersionUE5);
    Summary->SetNumberField(TEXT("licenseeVersion"), S.GetFileVersionLicenseeUE());

    Summary->SetNumberField(TEXT("BulkDataStartOffset"), S.BulkDataStartOffset);
    Summary->SetNumberField(TEXT("GatherableTextDataCount"), S.GatherableTextDataCount);
    Summary->SetNumberField(TEXT("GatherableTextDataOffset"), S.GatherableTextDataOffset);
    Summary->SetNumberField(TEXT("DependsOffset"), S.DependsOffset);
    Summary->SetNumberField(TEXT("SoftPackageReferencesCount"), S.SoftPackageReferencesCount);
    Summary->SetNumberField(TEXT("SoftPackageReferencesOffset"), S.SoftPackageReferencesOffset);
    Summary->SetNumberField(TEXT("SearchableNamesOffset"), S.SearchableNamesOffset);
    Summary->SetNumberField(TEXT("ThumbnailTableOffset"), S.ThumbnailTableOffset);
    Summary->SetNumberField(TEXT("AssetRegistryDataOffset"), S.AssetRegistryDataOffset);
    Summary->SetNumberField(TEXT("WorldTileInfoDataOffset"), S.WorldTileInfoDataOffset);
    Summary->SetNumberField(TEXT("ImportCount"), S.ImportCount);
    Summary->SetNumberField(TEXT("ImportOffset"), S.ImportOffset);
    Summary->SetNumberField(TEXT("ExportCount"), S.ExportCount);
    Summary->SetNumberField(TEXT("ExportOffset"), S.ExportOffset);
    Summary->SetNumberField(TEXT("NameCount"), S.NameCount);
    Summary->SetNumberField(TEXT("NameOffset"), S.NameOffset);
    Summary->SetNumberField(TEXT("PreloadDependencyCount"), S.PreloadDependencyCount);
    Summary->SetNumberField(TEXT("PreloadDependencyOffset"), S.PreloadDependencyOffset);
    Result->SetObjectField(TEXT("packageSummary"), Summary);
    FValues Names, Imports, Exports;
    for (const auto& Name : Asset.Names)
        if (Name) Names.Add(MakeShared<FJsonValueString>(Name->ToString()));
    for (const auto& I : Asset.ObjectImports)
    {
        if (!I) continue;
        auto Row = Object();
        Row->SetNumberField(TEXT("index"), I->Index);
        Row->SetStringField(TEXT("name"), I->ObjectName.ToString());
        Row->SetStringField(TEXT("path"), I->ObjectPath.ToString());
        Row->SetStringField(TEXT("class"), I->ClassName.ToString());
        Row->SetStringField(TEXT("classPackage"), I->ClassPackage.ToString());
        Append(Imports, Row);
    }
    for (const auto& E : Asset.ObjectExports)
    {
        if (!E) continue;
        auto Row = Object();
        Row->SetNumberField(TEXT("index"), E->Index);
        Row->SetStringField(TEXT("name"), E->ObjectName.ToString());
        Row->SetStringField(TEXT("path"), E->ObjectPath.ToString());
        Row->SetStringField(TEXT("class"), E->ClassName.ToString());
        Row->SetStringField(TEXT("template"), E->TemplateObject.ToString());
        Row->SetStringField(TEXT("super"), E->Super.ToString());
        Row->SetNumberField(TEXT("serialSize"), E->SerialSize);
        Row->SetNumberField(TEXT("serialOffset"), E->SerialOffset);
        Row->SetBoolField(TEXT("isAsset"), E->bIsAsset);
        Row->SetBoolField(TEXT("notForClient"), E->bNotForClient);
        Row->SetBoolField(TEXT("notForServer"), E->bNotForServer);
        Row->SetArrayField(TEXT("dependencies"), Packages(E->DependencyList));
        Append(Exports, Row);
    }
    Result->SetArrayField(TEXT("names"), Names);
    Result->SetArrayField(TEXT("imports"), Imports);
    Result->SetArrayField(TEXT("exports"), Exports);
    Result->SetArrayField(TEXT("dependencies"), Packages(Asset.DependencyList));
    Result->SetArrayField(TEXT("referencers"), Packages(Asset.DependentList));
    return Result;
}

FObject Catalog(IPakAnalyzer& Analyzer)
{
    Entries.Reset();
    Analyzer.GetFiles(TEXT(""), {}, {}, Entries);
    Entries.Sort([](const FPakFileEntryPtr& A, const FPakFileEntryPtr& B) {
        return A->OwnerPakIndex == B->OwnerPakIndex ? A->Path < B->Path : A->OwnerPakIndex < B->OwnerPakIndex;
    });
    FValues Rows, Containers;
    for (const auto& F : Entries)
    {
        auto R = Object();
        R->SetStringField(TEXT("path"), F->Path);
        R->SetStringField(TEXT("class"), F->Class.ToString());
        R->SetNumberField(TEXT("owner"), F->OwnerPakIndex);
        R->SetNumberField(TEXT("size"), F->PakEntry.UncompressedSize);
        R->SetNumberField(TEXT("compressed"), F->PakEntry.Size);
        R->SetNumberField(TEXT("offset"), F->PakEntry.Offset);
        R->SetStringField(TEXT("method"), F->CompressionMethod.ToString());
        R->SetStringField(TEXT("name"), F->Filename.ToString());
        R->SetStringField(TEXT("hash"), BytesToHex(F->PakEntry.Hash, sizeof(F->PakEntry.Hash)));
        R->SetNumberField(TEXT("blockCount"), F->PakEntry.CompressionBlocks.Num());
        R->SetNumberField(TEXT("blockSize"), F->PakEntry.CompressionBlockSize);
        R->SetBoolField(TEXT("encrypted"), F->PakEntry.IsEncrypted());
        R->SetNumberField(TEXT("dependencies"), F->AssetSummary ? F->AssetSummary->DependencyList.Num() : 0);
        R->SetNumberField(TEXT("referencers"), F->AssetSummary ? F->AssetSummary->DependentList.Num() : 0);
        Append(Rows, R);
    }
    for (const auto& S : Analyzer.GetPakFileSumary())
    {
        auto R = Object();
        R->SetStringField(TEXT("name"), FPaths::GetCleanFilename(S->PakFilePath));
        R->SetStringField(TEXT("mount"), S->MountPoint);
        R->SetBoolField(TEXT("hasKey"), !S->DecryptAESKeyStr.IsEmpty());
        R->SetNumberField(TEXT("size"), S->PakFileSize);
        R->SetNumberField(TEXT("files"), S->FileCount);
        R->SetStringField(TEXT("methods"), S->CompressionMethods);
        R->SetBoolField(TEXT("encryptedIndex"), S->PakInfo.bEncryptedIndex != 0);
        if (S->PakFilePath.EndsWith(TEXT(".pak")))
        {
            R->SetNumberField(TEXT("version"), S->PakInfo.Version);
            R->SetNumberField(TEXT("footerBytes"), S->PakInfo.GetSerializedSize(S->PakInfo.Version));
            R->SetNumberField(TEXT("indexBytes"), S->PakInfo.IndexSize);
            R->SetNumberField(TEXT("contentBytes"), S->PakInfo.IndexOffset);
            R->SetStringField(TEXT("indexHash"), S->PakInfo.IndexHash.ToString());
        }
        if (S->PakFilePath.EndsWith(TEXT(".ucas"))) R->SetNumberField(TEXT("version"), S->PakInfo.Version);
        Append(Containers, R);
    }
    auto Result = Object();
    Result->SetArrayField(TEXT("entries"), Rows);
    Result->SetArrayField(TEXT("containers"), Containers);
    return Result;
}

FObject Execute(const FObject& Request)
{
    const FString Op = Request->GetStringField(TEXT("op"));
    auto& Module = IPakAnalyzerModule::Get();
    if (Op == TEXT("open"))
    {
        TArray<FString> Files, Keys;
        Request->TryGetStringArrayField(TEXT("files"), Files);
        Request->TryGetStringArrayField(TEXT("keys"), Keys);
        if (Files.IsEmpty()) return Failure(TEXT("请选择 Pak、IoStore 或资源目录。"));
        FolderMode = Request->GetBoolField(TEXT("folder"));
        Module.InitializeAnalyzerBackend(Files[0]);
        ErrorMessage.Reset();
        GlobalContainerKeys.Reset();
        const TSharedPtr<FJsonObject>* Supplied = nullptr;
        if (Request->TryGetObjectField(TEXT("globalKeys"), Supplied))
        {
            for (const auto& Pair : (*Supplied)->Values) GlobalContainerKeys.Add(FString(Pair.Key), Pair.Value->AsString());
        }
        IPakAnalyzer& Analyzer = *Module.GetPakAnalyzer();
        if (!Analyzer.LoadPakFiles(Files, Keys) || !ErrorMessage.IsEmpty())
            return Failure(ErrorMessage.IsEmpty() ? TEXT("容器打开失败，请检查格式、分区和密钥。") : ErrorMessage);
        FTaskGraphInterface::Get().ProcessThreadUntilIdle(ENamedThreads::GameThread);
        return Catalog(Analyzer);
    }
    IPakAnalyzer& Analyzer = *Module.GetPakAnalyzer();
    if (Op == TEXT("registry"))
    {
        if (!Analyzer.LoadAssetRegistry(Request->GetStringField(TEXT("path"))))
            return Failure(TEXT("无法解析 AssetRegistry.bin。"));
        return Catalog(Analyzer);
    }
    if (Op == TEXT("key"))
    {
        const int32 Index = Request->GetIntegerField(TEXT("owner"));
        const auto& Containers = Analyzer.GetPakFileSumary();
        if (!Containers.IsValidIndex(Index)) return Failure(TEXT("容器不存在。"));
        auto Result = Object();
        Result->SetStringField(TEXT("key"), Containers[Index]->DecryptAESKeyStr);
        return Result;
    }
    if (Op == TEXT("detail"))
    {
        int32 Id = Request->GetIntegerField(TEXT("id"));
        return Entries.IsValidIndex(Id) ? Detail(*Entries[Id]) : Failure(TEXT("条目不存在。"));
    }
    if (Op == TEXT("cancel"))
    {
        Analyzer.CancelExtract();
        FTaskGraphInterface::Get().ProcessThreadUntilIdle(ENamedThreads::GameThread);
        return Object();
    }
    if (Op == TEXT("progress"))
    {
        auto Result = Object();
        Result->SetNumberField(TEXT("done"), Extracted);
        Result->SetNumberField(TEXT("errors"), ExtractErrors);
        return Result;
    }
    if (Op == TEXT("extract") || Op == TEXT("export"))
    {
        TArray<FPakFileEntryPtr> Selected;
        for (const auto& Id : Request->GetArrayField(TEXT("ids")))
        {
            int32 Index = int32(Id->AsNumber());
            if (!Entries.IsValidIndex(Index)) return Failure(TEXT("无效的选中项。"));
            FString Path = Entries[Index]->Path;
            Path.ReplaceInline(TEXT("\\"), TEXT("/"));
            TArray<FString> Parts;
            Path.ParseIntoArray(Parts, TEXT("/"), true);
            if (Parts.IsEmpty() || Parts.Contains(TEXT("..")) || Parts.Contains(TEXT(".")) || Path.Contains(TEXT(":")))
                return Failure(TEXT("条目路径无法安全导出。"));
            Selected.Add(Entries[Index]);
        }
        if (Op == TEXT("export"))
        {
            return Analyzer.ExportToJson(TEXT("/work/export.json"), Selected) ? Object() : Failure(TEXT("导出失败。"));
        }
        if (FolderMode || Selected.IsEmpty()) return Failure(TEXT("没有可提取的容器条目。"));
        Extracted = ExtractErrors = 0;
        Analyzer.SetExtractThreadCount(FMath::Clamp(Request->GetIntegerField(TEXT("threads")), 1, 8));
        Analyzer.ExtractFiles(TEXT("/output"), Selected);
        return Object();
    }
    return Failure(TEXT("未知操作。"));
}
}

INT32_MAIN_INT32_ARGC_TCHAR_ARGV()
{
    FTaskTagScope Scope(ETaskTag::EGameThread);
    if (const int32 Code = GEngineLoop.PreInit(ArgC, ArgV)) return Code;
    FModuleManager::Get().StartProcessingNewlyLoadedObjects();
    FPakAnalyzerDelegates::OnLoadPakFailed.BindLambda([](const FString& Text) { ErrorMessage = Text; });
    FPakAnalyzerDelegates::OnGetAESKey.BindLambda([](const FString& Path, const FGuid&, bool& Cancel) {
        FString Relative = Path;
        Relative.RemoveFromStart(TEXT("/input/"));
        FString Key;
        if (GlobalContainerKeys.RemoveAndCopyValue(Relative, Key))
        {
            Cancel = false;
            return Key;
        }
        Cancel = true;
        ErrorMessage = TEXT("AES:") + Relative;
        return FString();
    });
    FPakAnalyzerDelegates::OnUpdateExtractProgress.BindLambda([](int32 Done, int32 Errors, int32) {
        Extracted = FMath::Max(Extracted, Done);
        ExtractErrors = FMath::Max(ExtractErrors, Errors);
    });
    IFileManager& Files = IFileManager::Get();
    FFileHelper::SaveStringToFile(TEXT("ready"), TEXT("/work/ready"));
    while (!IsEngineExitRequested())
    {
        FTaskGraphInterface::Get().ProcessThreadUntilIdle(ENamedThreads::GameThread);
        if (Files.FileExists(TEXT("/work/request")))
        {
            FString Text, Reply;
            FObject Request;
            FFileHelper::LoadFileToString(Text, TEXT("/work/request"));
            Files.Delete(TEXT("/work/request"));
            auto Result = FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Request) && Request ?
                Execute(Request) : Failure(TEXT("无效请求。"));
            FJsonSerializer::Serialize(Result.ToSharedRef(), TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Reply));
            FFileHelper::SaveStringToFile(Reply, TEXT("/work/pending"), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
            Files.Move(TEXT("/work/response"), TEXT("/work/pending"));
        }
        FPlatformProcess::SleepNoStats(0.03f);
    }
    return 0;
}
