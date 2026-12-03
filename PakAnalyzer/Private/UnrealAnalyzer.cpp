// Copyright 1998-2019 Epic Games, Inc. All Rights Reserved.

#include "UnrealAnalyzer.h"

FUnrealAnalyzer::FUnrealAnalyzer()
{
	IoStoreAnalyzer = MakeShared<FIoStoreAnalyzer>();
	PakAnalyzer = MakeShared<FPakAnalyzer>();
	
	Reset();
}

FUnrealAnalyzer::~FUnrealAnalyzer()
{
	Reset();

	IoStoreAnalyzer.Reset();
	PakAnalyzer.Reset();
}

bool FUnrealAnalyzer::LoadPakFiles(const TArray<FString>& InPakPaths, const TArray<FString>& InDefaultAESKeys, int32 ContainerStartIndex)
{
	Reset();
	bool bResult = true;

	if (InPakPaths.ContainsByPredicate([](const FString& Path) { return Path.EndsWith(TEXT(".pak")); }))
	{
		bResult &= PakAnalyzer->LoadPakFiles(InPakPaths, InDefaultAESKeys);
		PakTreeRoots = PakAnalyzer->GetPakTreeRootNode();
		PakFileSummaries = PakAnalyzer->GetPakFileSumary();
	}
	
	if (InPakPaths.ContainsByPredicate([](const FString& Path) { return Path.EndsWith(TEXT(".ucas")); }))
	{
		bResult &= IoStoreAnalyzer->LoadPakFiles(InPakPaths, InDefaultAESKeys, PakAnalyzer ? PakAnalyzer->GetPakFileSumary().Num() : 0);
		PakTreeRoots += IoStoreAnalyzer->GetPakTreeRootNode();
		PakFileSummaries += IoStoreAnalyzer->GetPakFileSumary();
	}

	FPakAnalyzerDelegates::OnPakLoadFinish.Broadcast();
	
	return bResult;
}

void FUnrealAnalyzer::ExtractFiles(const FString& InOutputPath, TArray<FPakFileEntryPtr>& InFiles)
{
	TArray<FPakFileEntryPtr> PakFiles, IoFiles;
	for (const FPakFileEntryPtr& File : InFiles)
	{
		(File->OwnerPakIndex < PakAnalyzer->GetPakFileSumary().Num() ? PakFiles : IoFiles).Add(File);
	}
	if (!IoFiles.IsEmpty())
	{
		IoStoreAnalyzer->ExtractFiles(InOutputPath, IoFiles);
	}

	if (!PakFiles.IsEmpty())
	{
		PakAnalyzer->ExtractFiles(InOutputPath, PakFiles);
	}
}

void FUnrealAnalyzer::CancelExtract()
{
	if (IoStoreAnalyzer)
	{
		IoStoreAnalyzer->CancelExtract();
	}

	if (PakAnalyzer)
	{
		PakAnalyzer->CancelExtract();
	}
}

void FUnrealAnalyzer::SetExtractThreadCount(int32 InThreadCount)
{
	if (IoStoreAnalyzer)
	{
		IoStoreAnalyzer->SetExtractThreadCount(InThreadCount);
	}

	if (PakAnalyzer)
	{
		PakAnalyzer->SetExtractThreadCount(InThreadCount);
	}
}

void FUnrealAnalyzer::Reset()
{
	FBaseAnalyzer::Reset();
	if (IoStoreAnalyzer)
	{
		IoStoreAnalyzer->Reset();
	}

	if (PakAnalyzer)
	{
		PakAnalyzer->Reset();
	}
}
