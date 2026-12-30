
tell application "Microsoft Outlook"
    set newMessage to make new outgoing message with properties {subject:"El-Emane Tiba - SVHM Endoscopy Referral"}
    try
        set theAccount to (first account whose email address is "chamara.basnayake@svha.org.au")
        set account of newMessage to theAccount
    end try
    make new recipient at newMessage with properties {email address:{address:"Endoscopy.Waitinglist@svhm.org.au"}}
    make new cc recipient at newMessage with properties {email address:{address:"office@focusgastro.com.au"}}

    make new attachment at newMessage with properties {file:POSIX file "/Users/cbasnayake/Documents/Microsaas/Patient compiler tool/data/generated-forms/endoscopy/El-Emane_Tiba_SVHM_endoscopy_2026-12-31_085908.pdf"}
    open newMessage
end tell
