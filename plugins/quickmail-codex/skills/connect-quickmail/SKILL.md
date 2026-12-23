---
name: connect-quickmail
description: Open the private setup form when the user asks to connect or change the QuickMail mailbox in Codex.
---

Call the QuickMail `setup_mailbox` tool when the user asks to connect or change the mailbox. If Codex returns a link, give the user the clickable link to the short-lived local form. The form takes a QuickMail URL, mailbox email, and scoped API key. Keep the key out of the conversation. When the user confirms they finished the form, call `whoami` to verify the connected address.
