!macro customInstall
  Push $0
  FileOpen $0 "$INSTDIR\resources\housekeeper-language.txt" w
  StrCmp $LANGUAGE 2052 use_chinese use_english
  use_chinese:
    FileWrite $0 "zh"
    Goto language_done
  use_english:
    FileWrite $0 "en"
  language_done:
    FileClose $0
    Pop $0
!macroend