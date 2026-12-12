; Shell operations used by the electron-builder shortcut and uninstall templates.
; NSIS Win/COM.nsh and Win/Propkey.nsh provide the standard System plug-in bindings.
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"

!define ClassAct_ApplicationDestinations "{86c14003-4d6b-4ef3-a7b4-0506663b2e68}"
!define ClassAct_IApplicationDestinations "{12337d35-94c6-48a0-bce7-6a9c69d4d600}"
!define ClassAct_DestinationList "{77f10cf0-3db5-4966-b520-b7c54fd35ed6}"
!define ClassAct_ICustomDestinationList "{6332debf-87b5-4670-90c0-5e57b408a49e}"

!macro ClassActSetShortcutId shortcut appId
  System::Store S
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IPersistFile} r0 ""
  ${If} $0 P<> 0
    ${IPersistFile::Load} $0 '("${shortcut}",2).r1' ; STGM_READWRITE
    ${If} $1 == 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
      ${If} $2 P<> 0
        System::Call 'Oleaut32::SysAllocString(w "${appId}")p.r3'
        ${If} $3 P<> 0
          System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
          ; A 16-byte x86 PROPVARIANT with a BSTR at byte 8.
          System::Call '*(&i2 ${VT_BSTR},&i6 0,p r3,&i4 0)p.r5'
          ${IPropertyStore::SetValue} $2 '($4,$5).r6'
          ${If} $6 == 0
            ${IPropertyStore::Commit} $2 '.r6'
            ${If} $6 == 0
              ${IPersistFile::Save} $0 '("${shortcut}",1)'
            ${EndIf}
          ${EndIf}
          System::Free $5
          System::Free $4
          System::Call 'Oleaut32::SysFreeString(p r3)'
        ${EndIf}
        ${IUnknown::Release} $2 ""
      ${EndIf}
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
!macroend

!macro ClassActUnpinShortcut shortcut
  System::Store S
  System::Call 'Shell32::SHCreateItemFromParsingName(w "${shortcut}",p0,g"${IID_IShellItem}",*p.r0)i'
  ${If} $0 P<> 0
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_StartMenuPin} ${IID_IStartMenuPinnedList} r1 ""
    ${If} $1 P<> 0
      ${IStartMenuPinnedList::RemoveFromList} $1 '($0)'
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
!macroend

!macro ClassActRemoveJumpList appId
  System::Store S
  !insertmacro ComHlpr_CreateInProcInstance ${ClassAct_ApplicationDestinations} ${ClassAct_IApplicationDestinations} r0 ""
  ${If} $0 P<> 0
    System::Call '$0->3(w "${appId}")i.r1' ; IApplicationDestinations::SetAppID
    ${If} $1 == 0
      System::Call '$0->5()i' ; IApplicationDestinations::RemoveAllDestinations
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  !insertmacro ComHlpr_CreateInProcInstance ${ClassAct_DestinationList} ${ClassAct_ICustomDestinationList} r0 ""
  ${If} $0 P<> 0
    System::Call '$0->10(w "${appId}")i' ; ICustomDestinationList::DeleteList
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
!macroend
