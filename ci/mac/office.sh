#!/bin/bash
# vertical-pptx-setup 의 확인 스크립트가 진짜 Mac 에서 표본 덱을 PDF 로 바꾸는지 봄. 우리 Mac 박스는 화면에 로그인한 사용자가 없어 soffice 가 끝나지 않음
# 쓰기: bash office.sh <스킬 폴더> <작업 폴더>. 끝 줄 OFFICE-PASS 또는 OFFICE-FAIL
set -u
cd "$2" || exit 2
said=$(bash "$1/scripts/setup-check.sh" 2>&1); code=$?
printf '%s\n----\n' "$said"
bad=0
see() { if [ "$2" = 0 ]; then echo "OK $1"; else echo "BAD $1"; bad=1; fi; }
see '확인 스크립트가 끝까지 감' "$code"
grep -q 'pptxgenjs 4[0-9.]*, 전역. 표본 덱을 만듦' <<< "$said"; see 'pptxgenjs 가 표본 덱을 만듦' $?
grep -Eq 'LibreOffice [0-9.]+ .*표본 덱을 PDF 로 바꿈\(pdf-ok\)' <<< "$said"; see 'soffice 가 표본 덱을 PDF 로 바꿈' $?
! grep -q 'PDF 변환 미확인' <<< "$said"; see 'PDF 변환을 미확인으로 두지 않음' $?
[ "$bad" = 0 ] && echo OFFICE-PASS || { echo OFFICE-FAIL; exit 1; }
