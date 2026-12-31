# Changelog

All notable changes to Hippius Desktop, written for everyone — not just engineers.

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

**How to add to it:** put your entry under `[Unreleased]` in the same pull request as
the change, in the category that fits (Added / Changed / Fixed / Security / Removed).
Write what the user gets, not how it works — "uploads are faster on slow connections",
not "parallel chunk uploads with per-chunk retry". One line each.

**On release,** move the entries that shipped from `[Unreleased]` into a new
`## [version] - date` section below it, in a pull request into `staging`. Doing it
only on `main` does not last: the next promotion carries `staging`'s file over it.
When you resolve a conflict in this file, check that no entry was dropped.

---

## [Unreleased]

### Added

- **Your recovery seed, once, when you set up.** If you sign in with Google, Apple or GitHub, right after you choose your unlock password the app shows your 12-word recovery seed, with Copy and Encrypted file. Tick "I saved my recovery seed safely" and Continue, or choose Not now and back it up later from Settings, Security.
- **Settings, Security says whether your recovery seed is saved.** If you sign in with Google, Apple or GitHub, the Recovery seed row now reads "Saved on" and the date, or "Not saved yet" with Back up now. Finishing the backup with "I have written it down" counts as saved. For now this is kept on this computer only.
- **Keep both or Replace when an upload's name is already used.** Uploading a file or folder whose name is already in that place no longer fails: choose Keep both to add it as "report (1).pdf", Replace to put the new file in place of the old one, or Skip, with "Do this for all" when several names clash.
- **One "+ New".** The big blue button in the top bar is gone; the sidebar's "+ New" is now the main action, in blue, and the rail's New tile matches. Press Cmd N (Ctrl N on Windows and Linux) to open its menu from any Drive page.
- **Drop files on a folder to upload them into it.** Dragging files or a folder from your computer over a folder in My Drive lights that folder, and letting go puts them inside it, as on drive.hippius.com. Anywhere else in the folder they go into the folder that is open, as before.
- **Get the phone app from Settings, Devices.** Under your devices, App Store and Google Play buttons open the Hippius Drive app's store pages, as on drive.hippius.com. This computer's row has Rename, which opens its Device name in General.
- **Open Drive on the web from the account menu.** The menu is laid out like the one on drive.hippius.com: who is signed in, Theme, Settings, Open Drive on the web, then Sign out. Check for updates and the beta channel are in Settings, Updates. Your account address, with Copy and View on Hipstats, is now in Settings, Security.
- **Sync a folder from the New menu.** The "+ New" menus in the top bar and the sidebar now offer Sync a folder, from any page.
- **Search Settings.** Type in the field at the top of the Settings sidebar, or press Cmd K (Ctrl K on Windows and Linux), to find any setting by its name or a word you would use for it, like "dark" or "password". Pick a result to go straight to it.
- **A new account starts with a Hippius Drive folder.** Setup offers a Hippius Drive folder in your home folder, filled in, with Change to put it somewhere else and Not now to skip it. Once your unlock password is set it becomes your first synced drive, so Upload, the tray and dropping files on the window have somewhere to go from the start. Accounts that already have a drive see nothing new.
- **Help shows whether Hippius is up.** A System status card beside Docs and Community says if all systems are normal, slow or down, and opens the status page. Your tickets can be filtered to open or solved ones and sorted by status or by when they were last updated.
- **Hippius opens when you log in.** It starts quietly in the tray (the menu bar on a Mac), so your files keep syncing after a restart without a window popping up. It is on by default and can be turned off in Settings, General, under This computer. If you used Hippius before, it tells you once that this was turned on.

### Changed

- **The password you choose in "Set up sync" follows the unlock password's rule.** It needs at least 10 characters and a Strong rating on the same strength meter, instead of any 8 characters.
- **Closing the window keeps Hippius syncing on Windows and Linux.** The close button now hides the window to the tray, as it already did on macOS, so uploads, link alerts and the capture shortcuts keep working. The first time, a notification says Hippius is still running and how to quit. On a Linux desktop that shows no tray icons, closing the window still quits.
- **Downloads are quieter and end with Show in Finder.** Nothing shows while you pick where to save, cancelling the Save dialog no longer shows an error, and a finished download offers Show in Finder (Show in Explorer on Windows). A folder download shows one progress message that turns into the result.
- **Starring is silent; unstarring can be undone.** The star itself shows that a file is starred, so no message pops up. Unstarring shows a message with Undo.
- **A file still uploading shows Move to Trash greyed out**, with "Available when the upload finishes" on hover, instead of "Delete (Syncing in progress...)".
- **Allowing screen recording on a Mac starts with one button.** Before macOS has been asked, the dialog offers only Allow; Relaunch Hippius comes once there is something to apply. Settings, Screenshots & Recording now says that macOS 15 and later asks about once a month whether Hippius can keep recording, so that question is not taken for a lost permission.
- **The sidebar matches drive.hippius.com.** Captures now sits right under Shared, and in dark mode the icon of the page you are on is the same deeper blue as on the web.
- **Every page shows its name the same way.** Overview and My Drive no longer repeat a large title and subtitle under the top bar; like Shared, Starred and the rest, they show their name once, in the top bar.
- **Every page explains itself in the same place.** The small info icon now sits right beside the page name at the top of every page, as on drive.hippius.com. Point at it for a short line about the page, and open its guide from Learn more on My Drive, Shared, Starred, Captures, Storage & Plan, Notifications, Help and Settings.
- **Plainer words in a few more places.** Search shows "Recent uploads", and failed restarts, backups and copies say what to do next.
- **One clear message when a paid plan ends and you are over the free 10 GB.** The Drive and Overview banners, the upload dialog, the empty folder page and the Cancel plan dialog all say you have 30 days to download files or pick a plan, and that after that files over the free 10 GB are deleted, with the date when it is known. They no longer say "after a grace period" or that your files stay available. A cancelled plan that is within the free 10 GB just says you are on the free plan now. Older links in your share history read "Created on the web" instead of naming the console.
- **Dropping files on Overview, My Drive or Shared opens the short upload dialog.** What you dropped is already in it, ready to check or trim, with the drive in "Upload to" set to the one you last uploaded to, the same dialog Upload files and Upload folder open from the New menu. A drive shared with you as Viewer is no longer offered there, since files put in it would be refused.
- **Settings always shows its full sidebar, and the version sits beside "End-to-end encrypted".** Settings no longer collapses to a rail, so the sidebar toggle is hidden there and your Drive sidebar choice comes back untouched when you leave. At the foot of the sidebar the version (for example v0.6.28) is now on the same line as the encryption note.
- **The collapsed sidebar shows each item's name under its icon.** The same names as the open sidebar, on up to two lines, in Settings too. It is wide enough for the Mac window buttons, which no longer hang over the page, and Back and Search in Settings are full size. Your storage shows as a small ring with the percent used.
- **The welcome tour shows the app as it looks today.** Its pictures show the current Overview, sidebar, folder page and Security settings.
- **Help and Docs are in the top bar.** The "?" beside the bell opens Support (the Help page) and the docs; Settings is now last under Account in the sidebar.
- **Search shows where each file is.** Every result now has its drive and folder under its name, like "My Drive / Work", and Cmd K (Ctrl K on Windows and Linux) opens search on every page outside Settings, as well as Cmd F.
- **Hide or show the sidebar with Cmd \\ (Ctrl \\ on Windows and Linux).** Pointing at the page name says so. Every shortcut is listed under "?", Keyboard shortcuts, and they are written the same way everywhere, like "Ctrl+F". The "?" menu's Support is now called Help, like the page it opens.
- **Easier with a keyboard or screen reader.** Tab first offers "Skip to content", search keeps Tab inside it and puts you back where you were when it closes, and a screen reader hears the highlighted result. Shortcuts no longer open search or the New menu behind a menu that is already open.
- **Upload files and Upload folder from My Drive open the short dialog.** Choose or drop what to upload, and it goes to the drive you uploaded to last, or pick another under "Upload to". No more browsing folders first.
- **Switching how your plan is paid now takes two clear steps.** Switch payment cancels the subscription you pay for today, and once it ends a banner lets you subscribe again with a card or your Account Balance. You never pay for two plans at once, and a reminder tells you when it is time for the second step.
- **New share links last 7 days, and screenshot and recording links never expire, unless you choose otherwise.** The Share link dialog now starts on 7 days instead of 1 day. Links made after a capture or with Copy link no longer expire after 30 days; pick 1 day, 7 days or 30 days in Settings, General, Links expire after.
- **Settings look like Settings on drive.hippius.com.** Each group is an open band with its name in blue over it, and every switch or button sits right beside what it changes instead of across the window.
- **Storage & Plan looks like it does on drive.hippius.com.** How full your plan is sits beside your Account Balance, which says how long it keeps your plan going, then the plans, then your payments with how your plan is paid and when it renews.
- **A capture card whose link failed says so.** It reads "Link failed" instead of "Uploaded" beside "won't open", and Retry, which makes a new link, is its main button.
- **Plans work as they do on drive.hippius.com.** Every plan says Choose, the plan you hold has its own menu with Cancel plan, and a plan set to end can be resumed in one click. A move down or a cancel that waits for the end of your billing period now says so straight away instead of showing a long wait.
- **Trash looks and works like Trash on drive.hippius.com.** Each row has its own Delete forever and Restore buttons, the columns are Name, Location, Size, Deleted and Deleted in, rows are picked with a click (Cmd or Shift for more) instead of boxes, and File type, Size and Date range filters narrow the list.
- **Turn on auto top up from the app.** The Account Balance card says whether a monthly card top up is on, and its switch lets you pick an amount, change it or manage it on Stripe. A plan paid by card has Update card in its menu.
- **Top up by card without leaving the app.** Top up on the Account Balance card picks an amount and opens Stripe in your browser; crypto top ups still continue on drive.hippius.com. The plan you hold can also switch between paying by card and from your Account Balance from its menu.
- **Invoices and billing details in Storage & Plan.** Under History, the Invoices tab lists every invoice with its PDF, and Billing details shows your card and lets you set the company, address, tax ID and email your invoices carry.
- **Drop files anywhere and choose where they go.** Dropping files or a folder on the Overview, My Drive's list or Shared Drives asks which drive and folder they go to, online or on this computer, then uploads them there. No synced folder is needed.
- **Upload from the New menu without a synced folder.** Upload files and Upload folder ask which drive and folder, online or on this computer, then let you choose what to upload. Inside a folder they still upload straight into it.
- **Recent files fits the window.** The Overview shows as many recent files as fit, with no scrolling, and View all opens My Drive.
- **Captures show their link and Insights as two small icons.** In the list and on the cards, a capture's link and its Insights sit side by side in the same place on every row, with what they say (views, Insights off, no link yet) in their tooltips.
- The Overview's Upload sources card looks like the storage card beside it: one row of bars for Desktop, Web, Mobile and Other, with each one's number of files.
- Delete shows red only when it cannot be undone. Move to Trash stays plain, as Undo brings it back.
- The app version is back at the bottom of the sidebar, under your account.
- On and off switches look like switches, in light and dark.
- **Pick files with a click, and open them by name.** A click picks a file or folder, Cmd or Ctrl adds more and Shift takes everything in between; a click on the name or a double click opens it. The arrow keys, Enter, F2 and Delete work too, and a right click acts on everything you picked. The "Select" menu item is gone, as a click does it.
- **My Drive's lists are easier to read.** Folders show their size, files and date on one line, every menu in the app looks the same, and file details and the share dialog are short cards in the middle of the window. A new link's rules, links per person and emails are under More settings.
- **The same file menu wherever you open it.** Right-click and the card menu now offer Retry sync on a file that failed to upload, and Share folder and Manage access on a folder, like the row's menu. The folder's "..." menu no longer lists Shared links, which is in the sidebar.
- **Code and config files open in the viewer.** Python, JavaScript, shell scripts, SQL, YAML, TOML and INI files now show their text instead of asking you to download them.
- **Drive remembers how you sorted.** A folder or Overview sorted by name or size stays that way while you move around the app, and the grid no longer flashes the list for a moment when it opens.
- **Selecting a whole page says what it covers.** With a long folder split into pages, the selection reads "20 of 3,214 selected", so it is clear only the page on screen was picked.
- Dropping files from your computer now shows one clear "Drop to upload to" line over the folder, and Space on a selected row no longer scrolls the list.
- **Pick files with a click, and open them by name or with a double click.** Cmd or Ctrl adds to the selection and Shift takes everything in between. While something is picked, the line above the files shows how many, their size and what you can do with all of them. The arrow keys, Enter, F2 and Delete work too.
- My Drive shows each folder's size, number of files and date on one line, then where it is on this computer.
- The messages at the top of a page look the same everywhere and use fewer words: amber needs an answer, red is a stop, blue is under way.
- **Shorter, calmer messages.** Confirmations read "Link copied", "Ticket created" or "Copied" instead of "Copied Successfully!" or "copied to clipboard!", and they now appear centred under the page instead of half over the sidebar.
- **The Overview starts with your latest files.** It lists them from every drive and every device, and you can narrow the list by file type, size and date. Above it, your storage shows how full it is and what fills it, and a new card shows how much came from this app, the web and your phone. Your drives are on My Drive.
- The sidebar and the top bar have a lighter look, and your storage and plan are always in view in the sidebar. The app's version is now in the account menu, beside Check for updates.
- **Settings is easier to find your way around.** It now opens on General, with the choices people look for first on one screen: theme, "Skip Trash when deleting", how long links last, "Share with Hippius" in Finder and this computer's name. The rest is grouped under General, Account and App, and Back always returns you to the page you came from.
- The upload panel in the corner is smaller and calmer. It goes away by itself a few seconds after everything is synced, and stays while a file is waiting or has failed.
- **Signing in with Google, GitHub or Apple only finishes the sign-in you started.** Hippius Drive accepts the browser's answer only for a sign-in it opened in the last ten minutes, and if that sign-in is for a different account from the one on this computer, it asks "Sign in as ...?" before switching.
- **Exclude rules match the way you write them.** A rule that starts with `/` now matches only at the top of the drive (before, it matched nothing), and a rule with accented letters matches those names however your computer stores them. Files a rule newly matches stop syncing; nothing is deleted on either side.
- The bottom of the sidebar now says your files are end-to-end encrypted, above the app's version.
- **Chat shows unread messages in the sidebar.** The Chat item and its rail tile carry the same count as the Dock, and the page is called Chat, as in the sidebar.
- **The top bar shows where you are on Help and Notifications.** The "?" and the bell stay highlighted while their page is open. On very wide windows the top bar lines up with the page under it, and on short windows the collapsed sidebar fits every item.
- **Point at the menu bar icon to see if you are synced.** Its tooltip now says Hippius Drive is up to date, how many files are syncing, or how many failed. On Linux the tray menu has a single Open item, and the menu bar window no longer shows a chain block number under an access-key account.
- **Pausing a synced folder no longer asks first.** Pause syncing takes effect at once, and its message has a Resume button. In Settings the Finder switch is now called Finder integration, and says it covers the sync badges and right-click sharing.
- **Capturing is calmer.** The card after a capture shows the whole picture, not a cropped middle, and names the folder it really went to. Capture modes are listed in the same order in every menu and on the capture bar, the screenshot hint is one short line, and the Captures page and its folder dialog say less.
- **Revoking a link asks the same question everywhere:** "Revoke this link?", with Keep link and Revoke link. Copying a link now reminds you to share all of it, since the part after # is what opens it.

### Removed

- The move from the old Hippius S3 storage to Hippius Drive is removed: every account has moved, so the app no longer checks for it at sign-in or offers it.

### Fixed

- **Settings, Updates names the right version.** On a beta build the Release channel line said "Currently publishing" the latest stable version under a sentence about beta; it now says "The latest stable version is 0.7.0" on beta and "The latest beta is 0.7.1-beta.4" on stable. The update window also has a Later button, and its notes no longer sit under a second "Release notes" title.
- **The bell works from the keyboard.** With the notifications open, the arrow keys move between notifications, Mark all as read, Clear all and View more, and Enter opens the one you are on. Screen readers also hear when syncing starts, finishes or fails.
- **Your Account Balance is never shown higher than it is.** Balances are now cut down to the cent instead of rounded, so $9.999 shows as $9.99, the same figure Drive on the web shows.
- **A recording link you already copied keeps working when the server is slow to finish it.** Once the whole recording is uploaded, Hippius Drive keeps trying to finish the link in the background, even after a restart, instead of turning it off. You are told only if it really can't be finished.
- **A move no longer hangs when you leave the folder.** If you went to another page while a move was asking about a name that is taken or a shared folder, the "Moving" message stayed for good; the move now ends without moving those items. A video you made fullscreen no longer leaves the window fullscreen when you go to the next file or close it, and a video card that cannot show a frame shows its icon instead of loading forever.
- **A drive from another computer shows its own size and file count.** Opening a drive that is not synced here no longer shows the figures of the last drive you opened on this computer.
- When two drives sync a file of the same name at the same time, each has its own row in the sync status, and Show in folder opens the right drive.
- In the tray popover, pressing the three dots of a file again closes its menu, and an upload that finished while the popover was closed no longer shows a percentage when you open it again.
- **Drive keeps using the fastest Hippius server for where you are.** Setting or changing your unlock password could tie the app to one region for good, even after you travelled or that region had a problem. It now goes back to choosing automatically, and search, browsing, favorites and share pages use the fastest region too, not always Europe.
- **Keyboard shortcuts shows every key.** The list under Help, Keyboard shortcuts no longer cuts off the keys at its right edge, and it uses the same dialog style as the rest of the app.
- **The outline around "+ New" is no longer cut off.** Moving to it with the keyboard draws a complete outline, on Back in Settings too, and picking something from its menu with the mouse no longer leaves an outline behind.
- The links to the guide in the unlock password and encryption setup windows work again, instead of opening a page that no longer exists.
- **Photos attach to support tickets again.** A photo over 1 MB is made smaller before it is sent, and a file that could not be attached now stays in the reply with the reason and Try again, instead of disappearing.
- **A new account's first files have somewhere to go.** With no drive yet, the empty Overview and My Drive now lead with Sync a folder instead of an Upload button that could only say there was nowhere to upload. Dropping a folder on the window opens Sync a folder with it chosen, and uploading from a menu or the tray says to sync a folder first, with a button for it.
- **Sync a folder ends the same way from everywhere.** Once the folder is added you stay where you are, the new drive's row shows it syncing, and Open in the message takes you into it. A folder you picked before cancelling the drive password setup is no longer still picked the next time, a folder dropped on the tray popover no longer lands in the open dialog, and the folder picker is titled "Choose a folder to sync".
- Pages no longer show wrong facts while they load: My Drive keeps your folders when the file list could not be read, a drive shows no "0 B" before its size is known, Storage & Plan says nothing about a payment method until your plan is read and lays out the plans as they will appear, and Synced folders says once, not twice, when it could not load. With Reduce motion on in your system settings, loading placeholders and entrances stand still.
- **"Share with Hippius" in Finder turns on when another copy of Hippius is installed.** macOS lets only one copy of the app use the Finder extension; turning it on now moves it to the copy you are using, and if that is not possible the app names the other copy with a button to show it. When System Settings is needed, a button opens the right page for your version of macOS.
- **Sync status you can trust.** The tray, its tooltip, the Linux tray menu and each folder now say the same thing: "Up to date", "Syncing 12 files", "Paused", "Offline", "Storage full" or "3 can't sync", and a folder shows when it last synced ("Synced 2 min ago"). A paused, offline or failing folder no longer reads as all synced.
- **Upload to lists drives shared with you.** Upload files and Upload folder offer the shared drives you can add to that are not synced on this computer, as uploads from a drop did before, and remember one you used last. Upload folder inside a folder takes a dropped folder like the one at a drive's top, an empty folder offers Upload folder beside Upload files, and the upload message names the drive: "Uploading 2 files to Work".
- On Overview, pointing at a bar in the storage or uploads chart shows its count right above that bar again, with the sidebar open or collapsed, instead of near the top of the window. The filter menus on Shared, Trash and a shared drive's Added by also open under their button again.
- **Fewer jumps and clearer errors while pages load.** If notifications cannot be read, the bell and the Notifications page keep what they showed and offer Try again, instead of saying there are none. Error cards with a Try again button no longer also say "Try again later". Shared links appear once, in their final order, rather than shuffling when folder links arrive, and say so quickly when folder links cannot be read. Trash holds the place of its retention line and search while it loads, and the email settings load at the height they end up.
- **The menu bar and tray icon shows sync trouble.** A blue dot while files sync, amber when syncing is paused or offline, red when something needs you (sign in, storage full, files that can't sync), and no dot when everything is up to date. A sync with failures no longer shows the "done" mark.
- Starred shows where each item lives in a Location column with its own heading, as on drive.hippius.com.
- **A long recording's link keeps working if you step away while it uploads.** Your computer no longer goes to sleep on its own in the middle of the upload, which used to break the link you had already copied. The screen can still turn off, and closing the lid still puts it to sleep.
- A capture's link is never copied or opened without the part at the end that unlocks it. If that part is ever missing, the card says the link could not be made and offers to try again, instead of handing out a link that opens to "This link is incomplete".
- **One offline banner, not two.** With no connection, My Drive and the Overview show only "You're offline", instead of a second sync banner saying the same thing in other words.
- **Finished syncs no longer add to the bell's count.** They are still listed under the bell, already read, so the count shows only what needs you, like a sync that failed.
- The Linux package now names Hippius as its maintainer.
- While a list loads, its column names stay at the top and the loading rows sit under them, in Trash, Shared Links, Help, Invoices and Billing history.
- **A notification you click far down the list opens in view.** The list and the open notification now scroll on their own, so you never scroll back up to read it. The up and down arrows show the next one, and Delete removes it. In a narrow window the notification opens in place of the list, with a way back.
- The close button on the sidebar's gift card shows in dark mode.
- **Cancelling a plan quotes the same storage figure as the sidebar.** The cancel dialog said "You store 197.44 GB" while the sidebar said 212 GB for the same files; both now say 212 GB.
- **No "plan cancelled" banner while you have a plan.** After you subscribe again, or while a plan set to end is still running, My Drive no longer says your plan has been cancelled.
- **Top up on the "Account balance too low" banner opens Storage & Plan in the app** instead of the browser.
- Setting an unlock password now says your files open on the web and on other computers, instead of naming the old Hippius Console.
- **Easier to read and to use without a mouse.** Search placeholders are easier to read, tabs are readable in dark mode, and a few leftovers (the shared link badge, "coming soon" items, the account name) now follow dark mode. With Reduce Motion on, side panels, slides and fades stop moving too. Screen readers hear which folder an arrow opens, the page arrows by name and how a column is sorted.
- **Trash and "Skip Trash when deleting" no longer disappear after a slow start.** If the network was not ready when Hippius opened, Trash, its setting and sharing stayed hidden until the next launch. Hippius now asks again until the server answers.
- In Recent files, Captures and other lists with no folder, file names start at the left edge, without the empty space kept for a folder's arrow.
- Storage & Plan offers a plan only once it knows which one you have, and shows a card payment you finished in the browser when you come back.
- **Storage & Plan and Settings say what is true.** Card checkout says it opens in your browser, the top bar no longer offers Upgrade on Storage & Plan itself, a cancelled plan mentions the Free plan only to accounts that have one, and a failed renewal offers to update the card or top up. Billing notifications and the tray's Plan item open Storage & Plan in the app. In Settings, the RPC endpoint can be reset to the default, searching "sign out" no longer leads to Linked devices, and the gift banner stays out.
- A new account sees the same plans under an empty Drive as on Storage & Plan, and the plan you pick there opens right away.
- **Choose what syncs counts only for the drive you opened it for.** Files you left out of one drive could stay out of the next one you synced.
- Taking one file out of a selection changes only the folder it is in.
- A folder inside another one of the same name now opens itself.
- **Only the file that is moving shows as uploading or downloading**, not another one of the same name in a different folder or drive.
- The menu of a card in the grid stays with its file when a sync adds or removes files around it.
- Files you already see stay in the list when a refresh fails in Drive, Starred or the menu bar.
- **What could not be loaded now says so**, instead of looking empty: your plans, next charge, balance, last uploads, the folders in Move to and the messages of a support ticket.
- Notifications tell you when one could not be deleted or marked as read, and a row that could not be deleted comes back.
- A reply you are writing stays with its own support ticket when you open another one, and is still there if it could not be sent.
- "Folder added" shows only once the folder was taken, and a folder that can't be synced tells you why.
- **Plainer words in messages.** A file that was moved or deleted before it uploaded no longer says it will be retried, the account menu says Sign out, the sidebar search says Search files, and folder setup, Trash and shared link messages say what happened instead of "Something went wrong".
- The window keeps taking clicks after you close a dialog you opened from a menu.
- The message box in chat always stays in view.
- With the keyboard, you stay where you were in Trash, Shared links, support tickets and the files of an online drive when you tick a row or close a question.
- The screenshot editor puts the colours beside a selected arrow away while it asks how to save.
- Closing the update message while the app is starting no longer makes it start over.
- A sync notification no longer counts files from the account that was signed in before.
- **Closing the Share link dialog while a link is being made no longer mixes up links.** The link is never shown or copied under another file's name, and a message tells you which file's link was still created.
- **The Share link dialog always names the item being shared.** Choosing Share with Hippius in Finder while the dialog is open on another file, or the other way round, now switches the dialog to the newest one.
- Revoking a folder link right after making it now works.
- The copy button in the Share link dialog only says the link is copied once it is.
- **A folder named "migration" shows up as a drive.** The app used to hide any drive with that name and never start syncing it. If you added one, add it again after updating.
- **On Windows, a Hippius window left open on screen no longer grows for days.** After six hours with no clicks or typing it refreshes itself to give its memory back, whether it sits behind your other windows or in front of a locked screen. It waits while you have a dialog open or unsent text in a box.
- Setting an unlock password no longer stops drives from opening on this computer.
- A recovery phrase pasted with extra spaces, line breaks or capital letters now works everywhere it is used.
- Changing a capture option in the capture bar no longer undoes a link lifetime, or any other choice, you just set in Settings.
- Plan and cancellation screens now say why a payment page wasn't opened, instead of a general error.
- **Sync a folder says what went wrong in the dialog.** A folder that is already synced, sits inside one, cannot be read or cannot reach Hippius is explained under the folder you picked, in plain words, so you can pick another one. A folder that was added but could not start syncing closes the dialog and shows up in Your folders with its error. Your folders updates in place after you add one, without the list blinking.
- **Fewer update and sync messages that say nothing useful.** A background update check that fails, for example when the computer starts offline, no longer shows a red "Update failed"; one you started still does. Sync notifications name the folder instead of an internal label or the word "default", and a signed-out add or upload says to sign in rather than mentioning a wallet.
- **Sync messages read as plain sentences.** A file waiting to retry says so simply, and a payment shortfall now talks about your account balance instead of credits.
- **Signing in says what is going on.** Offline, the Apple, Google and GitHub buttons wait for a connection and say so. A browser sign-in that takes too long offers Back to sign in. An expired session now has a Sign in again button, a wrong access key is explained in plain words, and the Finder extension notice waits until you are signed in.

### Security

- **Markdown previews no longer load pictures from the internet.** Pictures stored inside the file still show; any other picture appears as its description instead.
- **Payment pages only open when they are genuine Stripe pages.** Before Hippius opens a checkout or subscription-management page in your browser, it checks the link points to Stripe, and shows a message instead of opening anything else.
- **Your recovery phrase and shown passwords stay out of screenshots and screen sharing.** On macOS and Windows, while your recovery phrase or a password you chose to show is on screen, the Hippius window is hidden from screenshots, recordings and screen sharing, and shows again once you hide it.
- **Hippius's log files no longer hold secrets or personal details.** Keys, tokens, recovery phrases, addresses and file names are removed as each line is written, not only when logs are sent to support, and the log files can be read only by your own user account.
- **Adding a symbolic link to a file now asks for the file it points to.** Hippius no longer copies or counts the file such a link leads to, and moving between drives only ever changes files inside the drives involved.
- **A support ticket can only carry a file you picked.** Attachments come only from the file picker, and a file over 20 MB is turned down when you pick it, with the reason, instead of failing after you send.
- **New screenshot, recording and Copy link links now expire after 30 days.** You can choose a different time, or Never, in Settings, under General.
- **Only the main window can create links or invite people.** Creating or changing share links, inviting people to a drive, approving invitations, resolving sync conflicts and starting or stopping virtual machines now work only from the main Hippius window. The menu bar's Copy link still makes a link for the file you pick.
- **Adding or uploading a linked folder to a drive is refused, like a linked file, so nothing outside what you picked is uploaded.** Hippius says the folder is a shortcut and asks you to add the folder it points to instead.
- **The app loads pictures only from Hippius.** Pictures inside previews and chat still show; the app no longer reaches other websites for them.
- **A copied recovery phrase no longer clears what you copy after it.** Hippius still takes the phrase off the clipboard after 30 seconds, but only if it is still there, and keeps it out of clipboard history.

## [0.6.30] - 2026-12-18

### Fixed

- **Try again after a failed card payment opens the card payment again.** It never pays from your account balance instead. If a payment was accepted but has not shown up yet, Try again only checks for it and never pays twice.
- **Sharing a drive always shares the one you picked.** With two synced folders of the same name, Share and Manage access could open the other one; the Share a drive list now also says where each of the two is.
- **Two online drives with the same name can no longer be mixed up.** If a drive that is only online has the same name as another drive, Delete, Share, Manage access and Sync now do nothing and tell you why, instead of possibly acting on the other drive.
- **A support ticket that cannot be sent now says why.** If something in the text stops it, the form tells you what to change and keeps what you typed, instead of showing a page of code. Logs are still sent as a file, and tickets are sent the same way as from Hippius Drive on the web.
- **Logs attach to support tickets again.** When you send a ticket with your logs, they now arrive as one text file, and if a file is refused the app tells you why.

### Security

- **Updated a web framework component** the app is built with to its latest patched version.

## [0.6.29] - 2026-12-17

### Fixed

- File previews are more careful: a file is only shown in the app as the type it really is, and the app's windows always stay on the app's own pages.

## [0.6.28] - 2026-12-11

### Added

- **The December gift is in the app.** Each week you can unwrap one gift from the sidebar, the banner at the top of the page or the bell: scratch the card to find a standard, silver or golden hippo. If your account still needs an email or a first upload, the gift tells you what to do and unlocks by itself once that is done.

### Changed

- **Links now open in Hippius Drive on the web (drive.hippius.com) instead of the console.** That covers new share links and shared drive invites, signing in with Google, GitHub or Apple, Billing and Top up, and referral links. Links you already sent still work.

## [0.6.27] - 2026-12-10

### Changed

- **You hear that a shared drive is full before you invite someone, not after.** When a drive already has as many people as your plan allows, the Share dialog says so ("8 of 8 people, plus you") and offers to upgrade, and it won't send an invite that could not get anyone in. The Subscription Plans page now shows how many people you can share a drive with on each plan (Plus 3, Max 8, Scale 20), and marks Plus as the most popular.
- **Plans show how many people can share a drive.** Each plan that includes sharing now says how many people one shared drive can hold.

### Fixed

- **File names line up.** When Trash holds only files, there is no empty gap before the names any more.

## [0.6.26] - 2026-12-09

### Security

- **Up-to-date libraries.** The app framework, the sign-in carousel and several other libraries Hippius uses are updated to versions with security fixes. Everything works as before.

## [0.6.25] - 2026-12-08

### Added

- **Saved NDAs.** Save an NDA text once and choose it again when you ask people to accept an NDA on any file or folder link. Rename or delete saved NDAs from the same place. The list follows your account, so NDAs saved in the web console show here too.
- Open a folder in Trash to see what is inside before you restore or delete it.
- Search Trash by name.
- **Deleted files go to Trash.** Deleting a file or folder, in the app or in your drive's folder on your computer, moves it to Trash, with Undo right after. Restore it from the Trash page (next to what is there now, if its name is taken), delete it forever, or empty Trash; items left there are deleted for good after the number of days the Trash page shows. Turn on "Skip Trash when deleting" in Settings to delete your own drives' files for good instead.
- **More choices for emails about your links.** Settings can turn on or off emails for return visits, accepted NDAs and people your allow list turned away, and each file link can send an email after every visit, only the first, or none. They appear once Hippius starts sending these emails.
- **Ask for an email and an NDA on folder links.** A folder link's Insights now show its rules as cards, like a file link: ask viewers to confirm their email with a code, let in only certain addresses or company domains, and ask them to accept your NDA before any file in the folder opens. A folder link with an NDA gets an NDA tab of who accepted and when, with Export and a Record for each accept. On paid Drive plans.

### Changed

- The unlock password strength bar now has four steps, Too short, Weak, Almost there and Strong, so you can see how far you are from Strong. It no longer shows a "bits" number.
- Storage and billing screens now tell you when your data couldn't be loaded, instead of showing zero.
- The welcome tour for new users is new: five short screens on privacy, folder sync, screen capture, sharing and your unlock password, with fresh pictures of the app in light and dark.
- Deleting a whole drive now shows the share links reminder in its own card, with a link straight to Shared Links.
- Side panels such as Insights now line up exactly with the edge of the file list, including the resize line.
- Trash now looks like your Drive's file list, keeps every column on one line even in a small window, and sorts by name, location, deletion date or size. Select many items at once with the checkboxes, Cmd-click or Shift-click, then restore or delete them all from the bar below. Restore is also in each item's menu.
- Selected files in Drive and Shared drives are now highlighted.
- A short folder no longer sits in a tall empty box in the card view: the box now ends at the last row of files.
- The Trash page's drive filter is the same small dropdown as the Drive filters, and Empty trash is a red button.
- File menus are shorter and grouped: view, sharing, organizing, this computer, details, then Move to Trash. Items that do not apply to a file are left out (View insights shows once a file has a link), the File Tracker link is under the hash in File Details instead of the menu, Edit image is in the right-click and card menus too, and Windows and Linux say "Show in Explorer" and "Show in folder".
- **Sync notifications say when files went to Trash.** Files you delete in your Drive folder that go to Trash now read "Moved 12 files to Trash" instead of "Deleted", and a folder link that is off while its folder is in Trash shows a Paused badge in Shared Links.
- **The Insights panel can be made wider.** Drag its left edge (or use the arrow keys on it) to widen it; it remembers the width, and a double click puts it back.
- **Insights charts are calmer and easier to read.** Softer bars and curves with one baseline, one label where it matters, and the exact number when you point at any part of a chart.
- **Viewers show by name and email.** A viewer who gave a name shows it with their confirmed email under it, one who gave only an email shows the email, and only someone who gave neither shows as "Anonymous viewer". Long names are no longer cut to a few letters.
- **Allow and block lists take emails and whole domains as chips.** Type or paste several at once; a mistyped entry is marked on the spot.
- **Link settings say when your Drive needs unlocking, with an Unlock button.** Settings that need your Drive unlocked show a small lock, and pressing one unlocks first and then carries on.
- **Link settings read more clearly.** Rules that are off say what that means ("Not asked", "None") instead of describing what they would do, and the Allow list and Expiry show their value without an On or Off beside it.
- **Link settings open in the Insights panel itself.** The gear slides Link settings in over the panel, for file and folder links alike, with a back arrow that returns you to the same tab and place. The Allow list and NDA open a step further in, Escape goes back one step, and closing the panel and opening it again for the same link brings you back where you were.
- **Links per person show how to upgrade on the free plan.** Links per person come with paid Drive plans, so on the free plan the box for adding people is replaced by an upgrade card, and any links already made stay listed to copy or turn off.
- **Word, PowerPoint and web page previews work better.** Word previews show which page you are on and fit the window, numbered lists, drawings and slide pictures show correctly, links open in your browser from a Links button, and Escape and the arrow keys keep working after you click inside a preview.
- **Apple comes first** among the sign-in options.
- **The app is about 7 MB smaller.**

### Removed

- The Wallet page (balance, send, receive, bridge and staking) is removed from the desktop app.

### Fixed

- GIFs in chat now load when a VPN or proxy app is running in fake-IP mode.
- **Screen recordings with system audio on Windows 11 no longer crash at startup.**
- **Shared drives synced to your computer now show who added each file.** In a locally synced shared drive, the Added by column and File details now show the teammate (or You / Owner) who uploaded each synced file instead of leaving it blank or attributing everything to the owner. Folders still show a dash.
- Files you delete or move leave the list right away, and come back with a message if it fails.
- Moving files shows "Moving…" the moment you start, then where they went or why they couldn't move.
- Moving a file in a drive you only browse no longer fails with "no longer there" for files uploaded from a Mac or Windows computer, and no longer waits on large drives.
- Trash always shows what it holds now: it loads fresh each time you open it instead of showing an old list first.
- The bar at the top of the window now names the Captures, Trash and Shared Drives pages, instead of "Welcome to Hippius Drive", and the referral share messages say "distributed storage".
- **You can move many files to Trash at once again.** Move to Trash in a file's menu selects that file and shows the selection bar (Cmd-click and Shift-click work too), so you can tick more files, then Move to Trash in the bar sends them all together with one Undo. It works in My Drive, in drives you browse from Hippius, in Shared drives, on Recent files and Starred, in list and card views. If some can't be moved, the message says which.
- **Move to Trash from Recent files finishes right away.** A file from a large drive, such as a phone backup with thousands of photos, no longer leaves "Moving to Trash" spinning for minutes, and the toast ends as soon as the file is in Trash.
- **Move to Trash works on files and folders you browse from Hippius.** In a drive or folder that isn't synced on this computer, the row menu, the right-click menu, the viewer and the selection bar now offer Move to Trash (and Delete forever where you own or manage the drive), with Undo like everywhere else.
- **Deleting a whole drive now says plainly that it doesn't go to Trash.** The confirmation reads "Drives don't go to Trash. This deletes every file in it for good." before you type the drive's name.
- **Show in folder on a recording or screenshot opens Captures.** From the sync queue, the capture's card or the menu bar, a capture now opens on the Captures page with it highlighted, also when your captures are kept in a folder inside another drive.
- **Viewer names and emails show in Insights on links made on another computer.** On a link that asks for an email, its viewers' names and confirmed emails, its comments and its NDA accepts now open on any of your computers, not only the one that made the link. While your Drive is locked, Insights says so and offers Unlock.
- **"Show in folder" in the sync queue opens the right place.** A screenshot or recording opens on the Captures page with it pointed out, instead of an empty folder in My Drive; a file in a paused drive or a shared folder opens where it really is.
- **A recording's card finishes as soon as its link is ready.** When your captures folder is inside a synced drive, the card no longer shows the copy saved to your drive as a second upload; that copy carries on in the sync queue.
- **A recording's card shows one upload, its link's.** Once the link is ready the card says it was copied and closes as usual, also when your captures go to a drive that isn't synced on this computer, where it used to start uploading again from 0. An info icon on the card explains that the link has its own encrypted copy and a backup goes to your Drive, and the upload list shows that backup as "Backing up to Drive", then "Backed up to Drive". If the backup fails, it says "Couldn't back up to Drive", the card or a notification tells you, and Retry sends it again.
- **Renaming a folder to a name with an accent works on a Mac.**
- **A link whose upload fails says so,** and offers Retry to make a new one.

### Security

- **Developer tools are disabled in released builds.** The built-in web inspector can no longer be opened in shipped versions of Hippius.
- **Signing in with your recovery phrase only signs a real Hippius sign-in request.** If the server sends anything unexpected, Hippius refuses to sign it and says plainly that sign-in couldn't be completed, instead of saying your recovery phrase is wrong.
- **A cryptography library Hippius uses is updated to its fixed release.** It fixes a calculation bug reported in it that affects some processors. Nothing changes in how you use Hippius.

## [0.6.24] - 2026-11-26

### Added

- **A notification when an update is ready, even when Hippius sits in the tray.** The update used to be offered only inside the main window, which is easy to miss when the app is minimized, behind other windows or in the tray. Now you also get a system notification, and the tray popover shows "Hippius x.y.z is ready to install" until you update.
- **Star files, folders and drives.** Choose Star from any file, folder or drive menu, the preview or the selection bar, and find everything you starred on the new Starred page in the sidebar. It looks and works like your Drive, in list or card view: starred folders and drives expand with their arrow or open right there on the Starred page, and each item says where it is. Starred items show a small star beside their name, and your stars are the same in the phone app and on the web.
- **See the phones and computers linked to your account.** Settings has a new Devices section that lists each one with when it was last active, and you can unlink any of them except the computer you're using. This computer now appears there, and on your other devices, under its device name.
- **A computer unlinked from another device signs out and says why.** If you unlink this computer from your phone or another computer, Hippius signs out the next time it checks and explains it on the sign-in screen. Everything it uploaded stays in your drive, and signing in again links it back.
- **More about your photos in File details.** File details now show when a photo was taken and last changed, the camera it came from, and which of your devices uploaded it, whenever that is known.
- **File Details now shows every part of a large file, each with its own File Tracker link.** Files over 8 MB are stored in 8 MB parts, so their Arion Hash row now lists every part, with copy and a File Tracker link for each, and the info icon beside it explains how the file is stored.
- **End a link on a date you pick, a watermark switch, and each viewer's visits.** A file link's Expiry can now be any day up to a year ahead, beside 24 hours, 7 days, 30 days and Until I revoke it. The watermark on a PDF is its own switch, so a file can be watermarked and still downloadable. In Insights, open a viewer to see each of their visits, how long they stayed and, for a document, the time they spent on each page. A signer's typed name now shows in the NDA tab and goes into the export and the Record.
- **A link's rules at a glance, and a record of each NDA accept.** The Share dialog and Insights' Link settings now list a link's rules as cards (Ask for email, Allow list, NDA, Watermark, Download, Expiry, Password), each saying On or Off with a short value; open one to change it. The NDA tab is a table you can export as a spreadsheet, and each accept has a Record you can save: the file's name, the full NDA text with its fingerprint, the signer's email and the time they accepted.
- **Know when your links are opened.** While Hippius is running it tells you when your shared links get new views, a few at a time ("3 new views on deck.pdf"), and clicking the notification opens that link's Insights. The tray shows your last three link events with See all for Shared Links, and Settings, Notifications has a Link activity switch to turn them off.

### Changed

- The sign-in screen now shows what Hippius Drive does, in livelier slides: a network that keeps your files when part of it goes offline, files locked on your computer before they leave it, and screen recordings you can send as a link.
- **New folder links count views on paid plans.** A folder link now starts with Insights on for a paid Drive plan, as a file link does, and stays off on the free plan.
- **Updates finish on their own.** After an update installs, Hippius restarts by itself, and only asks first if a recording or upload is in progress.
- **A recording's link is ready sooner, and the card shows how long is left.** When you stop a recording, its share link is now made before the file goes into your drive, so the two no longer compete for your connection, and the link is copied the moment it exists. While it is made, the capture card shows how far the link has got and roughly how much time is left, instead of "Creating link…".
- **A clearer Free plan watermark.** Free plan screenshots and recordings now carry a small dark pill reading "Recorded with Hippius" with the Hippius logo, so it is easy to read on light screens as well as dark ones. It sits in the same corner as before.
- **A recording's link is copied the moment you stop recording.** You can paste it in chat straight away while the recording finishes uploading, and the chat shows its preview picture right away; the card shows how far the upload has got, and if the upload fails the card and the notification tell you the copied link won't open, and the card offers Retry. Long recordings also upload faster.

### Fixed

- **Expiry in Link settings opens its list.** Choosing how long a link lasts no longer closes Link settings; the list opens and the choice is saved, in a narrow window too.
- **Steadier sign-in slides.** The pictures on the sign-in screen no longer sway or shake; only their own animations move.
- **Hippius Drive restarts itself if its background work stops**, instead of staying open without syncing while it keeps using more and more memory. This mostly helped Windows computers that leave the app running for days. If it has to restart twice within an hour, it tells you instead of trying again.
- **Hippius Drive uses less memory when it stays open for days.** Windows that are hidden or minimized give memory back sooner once it starts to grow, and the app no longer piles up requests while it waits for an answer.
- **Captures saved in a folder inside one of your drives show on the Captures page.** If you picked a folder in, say, your Documents drive, the Captures page now lists the screenshots, recordings and folders in it, also while that drive is paused on this computer, instead of only saying where they are.
- **Hippius Drive is called Hippius Drive on your Mac too.** Your Applications folder, Launchpad, Spotlight and the Dock now show the app as Hippius Drive instead of Hippius. It is still the same app, so updates keep installing over your current copy.
- **NDA records no longer show a raw placeholder.** On a link that doesn't ask for an email, the NDA record leaves out the Recipient line instead of showing the placeholder, and any other unknown value reads as plain words.
- **Clearer link rules.** The Watermark card says "Date, and email when known", the first-open email switch says it covers every link, and a password link's NDA card says why it can't have one.
- **Beta updates show their release notes.** The update dialog on the beta channel now lists what changed, instead of only "Beta Build".
- **Hippius uses less memory when it is left running for days, most of all on Windows.** Windows kept a little memory for every update the app's windows received and never gave it back. The app now sends its windows far fewer of those, and refreshes a window that has been hidden or minimized for a couple of hours to give the rest back.
- **A person's link made from a link with an NDA now asks them to accept it.** Hippius adds your NDA to each new person's link as it is made, so the link opens for them once they accept. If that cannot be done, the link says so and offers Try again instead of sending a link that would not open. Adding people on a free plan now says links per person come with paid Drive plans.
- **A move between drives that stopped half way no longer holds space for a day.** If Hippius closed while moving files to another drive, it now cancels that unfinished move the next time you sign in, so the destination's space comes back at once.
- **Folders that hold only empty folders can move to another drive.** Before, Hippius refused them.
- **The free recording count matches Hippius.** Only screen recordings count toward the 25 free recordings, even renamed ones; other videos in the captures folder no longer do.
- **The warning before moving a shared folder counts every link.** A drive manager now sees the links others made on that folder too.
- **A recording the Free plan can't take says why.** When a recording can't upload because your 25 free recordings are used up, or because it is longer than the Free plan's 5 minutes, the sync list and the file's row now say so, and the capture card offers Upgrade, instead of "Sync failed. Please try again."

### Security

- **New file links no longer contain the file's key.** A file link made from the app holds a key of its own, and Hippius hands over the file's key only to someone who opens the link, so a link that was forwarded or leaked stops working for good once you revoke it, unless someone had already opened it. Copy link, chat previews, comments and viewer emails work as before for links made on this computer.

## [0.6.23] - 2026-11-19

### Added

- **A link of its own for each person.** After making a file link, type the names or emails of the people it goes to and each one gets a separate link to the same file, with no second upload. Copy a link, copy them all, or open one in your mail app, and turn off one person's link while the others keep working. Insights gains a People tab showing who opened their link, how often and, for a document, how far they read. Names stay private to you.
- **Export a link's viewers as a spreadsheet.** Insights has an Export CSV button beside Link settings that saves who viewed, how often, when they last looked, how much they watched and, for a document, how many pages they read, in the same columns as the web. You choose where the file goes, and it opens cleanly in Excel, Numbers or Google Sheets.
- **Ask viewers to accept an NDA.** A file link can now ask people to accept your terms before the file opens, and its Insights show who accepted and when. On paid Drive plans; the text stays private to you and your viewers.
- **Insights for folder links, and views at a glance on Shared Links.** A folder link now has Insights, like a file link: which files were opened, how many times and by how many people, how far people read each document and how long they spent on it, and who opened what. Turn a folder link's Insights on or off, and save its activity as a CSV file. Shared Links also shows each link's views and comments, with an Insights button on every row. Who opened what comes with paid Drive plans.
- **Move files and folders to another drive.** Move to… gets a drive picker, so files and folders can go from My Drive to a shared drive, back, or between shared drives. The move shows its progress and can be cancelled, and it moves everything or nothing. Moving a shared folder turns off its links and folder access, and you are asked first. It appears once Hippius turns it on for your account.

### Changed

- **The app is now called Hippius Drive.** It matches the Hippius Drive app for iPhone and Android: the name beside the logo, the sign-in screens, the window title, the menu bar, the tray and the update messages all say Hippius Drive. Nothing moves: your files, folders, sign-in and settings stay as they are, and updates install over your current copy as before.
- **A roomier Insights panel.** Insights is wider, matching the web, and its tabs sit in one clean row with each count beside its name, so every tab and number reads in full.
- **Clearer page charts for shared documents.** The Pages tab in a document link's Insights now shows two charts, as on the web: where people stopped reading, with the page after which most left, and the time spent on each page, with the page people spent longest on. Point at a chart, or use the arrow keys, to read any page.

### Fixed

- **Link emails are no longer offered to accounts without an email address.** An account that signs in with an access key no longer sees an "email me" switch that could never send anything; the Share dialog and Settings say to sign in with Google or Apple to get these emails.
- **A shared document's Insights no longer shows a video length.** The line under a PDF, Word or PowerPoint file's name could show a time such as 0:10 as if it were a recording; it now appears only for recordings.
- **Link settings switches in Insights work on a Mac.** Pressing Insights, Comments, Reactions or Allow download in a link's settings closed the settings instead of changing the switch. Each switch now changes, and the settings stay open until you press Escape, click outside or press the gear again.

## [0.6.22] - 2026-11-13

### Changed

- **Move to… is easier to use.** The window is wider, so file and folder names fit, and it reads clearly in light and dark mode. The path is at the top, with a Back button once you're inside a folder and New folder beside it. Cancel sits next to Move to, and when a folder can't take the move, the reason appears beside the buttons.

## [0.6.21] - 2026-11-13

### Added

- **Preview WMV, AVI, MKV and other videos.** Videos the viewer could not play before now open in Hippius: on Mac and Windows that includes Windows Media (.wmv), AVI, MKV, FLV, MPEG (.mpg) and camcorder (.mts, .m2ts) files, converted on your computer as they play so even a long video starts in a few seconds and you can skip ahead. On Linux, MKV and other files whose picture is already H.264 play; the rest offer Download. Nothing is sent anywhere.
- **Ask for an email before a share link opens.** A file link can now ask viewers to confirm their email with a code before it opens, from the Share dialog and from Insights' Link settings. Let in only certain addresses or whole company domains, or keep some out. It comes with paid Drive plans and appears once Hippius offers it for your account.
- **See who opened a link that asks for an email.** Insights names each viewer by the email they confirmed, so you know exactly who read your document.
- **Allow download on a new link, and watermarked PDFs.** The Share dialog's finished link now has the Allow download switch too, and it says what turning it off does: the link's page hides its download button and marks each page of a PDF with who is looking.
- **Turn off downloads on a share link.** Insights' Link settings has an Allow download switch for each file link. Turn it off and the link's page hides its download button, so people view the file without a one-click download. It only discourages saving: anyone with the link can still keep what they see. Turning it off comes with paid Drive plans, and on the free plan the switch shows an upgrade prompt instead. It appears once Hippius offers it for your account.
- **Move files and folders within a drive.** Choose Move to… from a file or folder's menu, the right-click menu or the selection bar, pick a folder (or make a new one) and press Move to. The Move to… window shows where you are with a Back button, and New folder sits beside it. Or drag files onto a folder, an open folder's rows or a folder in the path at the top. Cmd-click (Ctrl-click on Windows and Linux) and Shift-click pick several files at once. Moved files are not uploaded again, the message after a move has Undo, and when a file of the same name is already there you choose Keep both, Replace or Skip.
- **Insights for every file, not just captures.** Any file in any drive now has "View insights" in its menu. A file without a share link opens Insights with a "Create link" button: press it and the link is made and copied, with views, comments and reactions counted where your plan includes them. Insights says beforehand exactly what the new link will count.
- **A note when a video plays without its sound.** If a video's audio can't be played on your computer, the viewer says so instead of staying silent.

### Changed

- **Dragging works the way Finder does.** Drop on any row of an open folder, file or subfolder, at any depth, and the item goes into the folder that row belongs to, with that whole folder lit up while you hover. In Move to…, New folder now has its own Create folder and Cancel buttons, then opens the new folder ready to move into.
- **The unlock screen speaks plainly.** It asks for your unlock password, says "Wrong password. Try again." when it doesn't match, and keeps what you typed selected so you can retype straight away. It calls your 12 words your recovery seed, or your access key if you sign in with them, and "Forgot your password?" explains that we can't reset it and how to set a new one. The show and hide button works from the keyboard, password managers can fill the field, and a note appears when Caps Lock is on.
- **Shared Links shows a page at a time.** Active links and History each show 10 rows per page with a pager underneath, the same as Shared Drives, and sorting goes back to the first page. A link the Drive points you to opens on the page it sits on.
- **One "Secure link" section in the share dialog.** Who can open the link, its password, how long it lasts and "Email me when a link is first opened" now sit together when you share a file or folder. Once the link is made you can change how long it lasts right there, without going to Shared Links.
- **Insights start on for PDF, Word and PowerPoint links on paid plans.** A new share link for a .pdf, .docx or .pptx file now starts with Insights on, the way screenshots and recordings do, so you see who opened it without turning anything on. Comments and reactions stay off, you can still turn Insights off before or after sharing, and links on the free plan are unchanged.
- **Forgot your password? shows the way back for your account.** Signed in with Google or GitHub, it offers your recovery seed. Signed in with an access key, it offers to set a new password with your access key, or to sign in with it instead.
- **One name for the 12 words.** Settings, onboarding, recovery and the sync banner now call them your recovery seed, or your access key if you sign in with one, instead of a "mnemonic seed" or "passphrase".
- **Change Unlock Password keeps what you typed** after a wrong current password, instead of clearing it.

### Fixed

- **Moving and renaming in a drive shared with you works.** Moving a file or renaming it in someone else's drive said it was done but left it where it was. It now moves, and anything the server could not move says so instead of claiming success.
- **Upload to a drive shared with you without a plan of your own.** The drive's owner pays for its storage, so uploading files and folders into it no longer asks you to subscribe or upgrade. If the drive is out of space or frozen, Hippius now says the owner needs to sort it out.
- **Pages seen per viewer.** Insights for a PDF, Word or PowerPoint link now says how many pages each viewer saw ("3 of 12 pages"); the count was missing for every viewer.
- **No empty Pages tab in Insights.** Insights for a PDF, Word or PowerPoint link shows its Pages tab only once Hippius reports page by page numbers for it, so you no longer see an empty tab, or a locked one on the free plan, for numbers that aren't there yet.
- **A link made in the web app, the browser extension or on another computer now shows on any file, not only screenshots and recordings.** A PDF or any other file you shared elsewhere gets its link icon, Copy link in its menu and its existing link in Share via link, without restarting the app.

### Security

- **A damaged Word, Excel or PowerPoint file can no longer freeze Hippius.** Previews now check these files before opening them, and one that is broken or built to overload the viewer shows a Download button instead.
- **A compression library Hippius uses is updated.** It fixes security issues reported in it.

## [0.6.20] - 2026-11-06

Dropping files onto the app uploads them again.

### Fixed

- **Dropping files onto the app uploads them again.** Drag files or a folder from Finder, Explorer or your file manager onto Overview, the Drive page, Shared Drives, or any drive or folder, including drives that are not synced to this computer. Inside a drive or folder they go straight there; elsewhere the app asks which drive to put them in. When a drop cannot be uploaded, the app now says why instead of doing nothing.

## [0.6.19] - 2026-11-04

Plans & Billing now opens as its own page, right in the app, instead of inside Settings.

### Changed

- **Plans & Billing opens as its own page.** Choosing Plans & Billing in the sidebar now opens your plan, balance and billing history right in the app, with the sidebar staying where it is and the page named Plans & Billing at the top, instead of taking you into Settings. Upgrade and top up prompts, and the low credits notification, go there too. Its help tip now talks about your account balance in dollars rather than credits. The Settings list is also one clean list, without the lines between its entries.

## [0.6.18] - 2026-11-03

Capture works over full-screen apps on Mac, a screenshot or recording can be saved to your Desktop,
and dragging a capture from its card drops the file itself into Slack, Mattermost, WhatsApp, Mail or Finder.
Insights has a cleaner layout, Screenshots & Recording settings are grouped so each one is easy to find,
and blocking someone on a share link marks all of their comments.

### Added

- **Save a screenshot or recording to your Desktop.** The capture card's More menu has Save to Desktop, which puts a copy of the capture on your Desktop in one click, and so does the menu of any file on this computer on the Captures page, in Drive, in Recent Files and in the menu bar window, right under Reveal in Finder. In Settings, Screenshots & Recording, turn on "Also save a copy to the Desktop" to have every screenshot copied there as soon as you take it, with recordings as a second choice. The capture in Hippius and its link stay as they are, and a file already on your Desktop with the same name is never replaced: the copy gets a number instead.
- **Drag a screenshot or recording straight into another app.** Drag the picture on the capture card into Slack, Mattermost, WhatsApp, Mail, Finder or a website's upload box and it drops the image or video file itself, the same as dragging it from Finder or Explorer, instead of a long string of text. The card stays put while you drag.

### Changed

- **Insights has a cleaner layout.** The panel shows the file's name, a larger preview, the link with a Copy link button, then the views, viewers and comments (or how much of a recording people watched) in one row, with Comments, Viewers and Reactions as tabs below. Each thing appears once, a switch that is off is named next to the share date, and Link settings is the gear.
- **The beta channel dialog is calmer.** Switching to or from beta uses the app's usual blue style instead of a yellow warning, with shorter wording that still says beta builds are not fully stabilized.
- **Screenshots & Recording settings are easier to find your way around.** Settings are now grouped under Shortcuts, Saving, Sharing and Recording, each with a short line saying what it does, and every switch sits in the same place on the right. Choices that depend on another, like including recordings in Desktop copies, sit right under the one they belong to.
- **Blocking someone on a share link now marks all of their comments.** In Insights, every comment that person wrote under a name shows as Blocked, and Unblock on any of them lifts it for all. Blocks also still show after you close and reopen Insights. A comment someone left anonymously is only marked when you block through that comment.
- **A clear message when your plan doesn't include a link setting.** If Hippius turns down switching on Insights, Comments or Reactions because your Drive plan doesn't include them, you now see that they come with paid Drive plans instead of a connection error.

### Fixed

- **Dragging a capture's picture into another app drops it on Mac.** Dragging the picture on the capture card into WhatsApp, Slack, Mattermost, Finder or any other app now drops the screenshot or recording there, instead of sliding back to the card. A click on the picture still opens the editor, and a drag never opens it too.
- **Screenshots and recordings over full-screen apps on Mac.** The capture shortcut now opens the crosshairs and capture bar right on top of an app in full screen, and the recording controls, camera and capture card show there too, so you are no longer taken out of full screen before you can capture it. Opening it from the menu bar window still needs you to leave full screen for now.

## [0.6.17] - 2026-11-02

Large files upload faster to drives you don't sync on this computer. Every file with a share link has Copy link
in its menu, deleting a capture can turn off its links too, Insights let you copy a capture's link and preview
it, links you already made show everywhere, and the sidebar is laid out like the web app's.
This release also tightens what the main window can reach and fixes many small things in Insights and Shared Drives.

### Added

- **Copy a file's link from its menu, and see the link it already has before sharing again.** Every file and folder that already has a share link now has "Copy link" in its menu, just above Share via link: on the Drive, the Captures page, Recent Files on Overview, folders, Shared Drives, the right-click menu and the file viewer. It copies the link you already have and never makes a new one. If Hippius is locked on this computer it reads "Unlock to copy link" and copies the link once you unlock. Share via link now opens on the existing link, with a Copy button, when it was made, when it expires, whether it has a password, and a way to manage it in Shared Links. You can still make a separate link from there.
- **Copy a link and see the capture from its Insights.** Insights now shows the link itself, with a Copy link button, hidden until you choose to show it in full, so it stays private if the panel is on screen while you record. If Hippius is locked on this computer, Unlock to copy brings the link back without closing Insights; a link whose key isn't on this computer says so. Screenshots and recordings also get a larger preview at the top of Insights: the picture, or the recording muted with its controls, with a button to open it full size.
- **Deleting a capture can turn off its links too.** When a screenshot or recording you delete has share links, the delete dialog offers "Also turn off its links", ticked, so nobody can open them afterwards. If a link can't be turned off, Hippius says so and points you to Shared Links.

### Changed

- **A tidier sidebar, laid out like the web app's.** Drive is its own section with My Drive, Shared Drives and Captures. Plans & Billing moves out of Settings into Account, above Wallet and Referrals. Documentation shows that it opens in your browser, and Settings puts related options together.
- **Large files upload faster to drives you don't sync on this computer.** A big file added to a Drive folder that isn't synced here now goes up several pieces at a time instead of one after another, which is much quicker on connections far from our servers.
- **Insights buttons line up.** On the Captures page each capture's Insights button sits at the end of its name, so the buttons form one tidy column instead of following each name's length, and the link icon stays right after the name. The button looks the same as on the web app, and shows just its icon when the window is narrow so long names stay readable.
- **The capture card asks before throwing something away.** Discard on a capture that didn't upload, and Revoke link, now ask first, and Copy link says when it couldn't copy, with Try again.
- **The capture bar says what a chat preview sends.** Under "Show a preview in chats" in its Options menu, a short line says a readable preview and the file name go with the link, so you can turn previews off right there.
- **The Free plan watermark on recordings sits a little higher.** It now shows just above the player's timeline and buttons on a share page, instead of hiding under them while the video plays. Screenshots keep it in the bottom-right corner.

### Fixed

- **Links you already made show everywhere, and Copy link copies them.** A screenshot or recording shared from the web app, the browser extension or another computer now shows its link icon in Recent Files on the Overview and in the menu bar window, not only on the Captures page. Copy link in the menu bar window copies that link straight away instead of making a second one, so you no longer end up with two links and a second upload counted against your storage. If the link was made somewhere this computer can't copy it from, Hippius says so rather than making another.
- **Free plan screenshots keep their watermark after editing.** Cropping or drawing over the corner in the screenshot editor no longer saves or copies a picture without it.
- **The recording controls say when Pause, Resume or Mute didn't work.** The pill tells you the recording carries on as it was and offers Try again, and the captures folder dialog offers Try again when it can't check the folder.
- **Create link in Insights always gives the link to the right capture.** If you opened another capture's Insights while a link was still being made, the new link could show on that other capture instead. It now stays with the capture you made it for.
- **Copies of uploaded captures no longer pile up on your computer.** The temporary copy Hippius keeps while a capture's card is open is removed when you sign out or next open Hippius, once the capture is in your drive. Captures that didn't upload are always kept.
- **Opening your own capture's link no longer counts as a view.** When Hippius opens a new capture's link in your browser, that visit is marked as yours, so the view count starts at zero.
- **Shared Drives says when it can't load, instead of saying nothing is shared.** Offline or when Hippius can't be reached, the page used to show loading rows forever, or say you haven't shared a drive or that nothing is shared with you. It now says the list couldn't load, says when you're offline, and Try again (or getting back online) brings your drives back.
- **The free plan's 25 recordings include ones still waiting on this computer.** Recordings kept after "Not now" or waiting for Retry now count before you start another, and once you have 25, the rest stay safely on this computer with Upgrade and Retry instead of uploading.
- **A link's Insights, Comments and Reactions switches stay the way you set them.** Turning one off right after making a link could be undone a moment later, and a change sent from a screen that was out of date could put back another switch. Each change now sends only the switch you flipped, waits for the link's own settings to be saved first, and the switches then show what the link really has. When Hippius can't be reached to check them, or can't turn them on for a new link, it says so instead of showing them all off.
- **Insights and Settings no longer say you can see who viewed a link.** You see how many people viewed and for how long, and a name only when someone comments under one. Settings, Screenshots & Recording, and the free plan's Insights preview now say that.
- **Create link in Insights no longer makes a second link for a capture that already has one.** If Hippius couldn't load your links, Insights used to say the capture had no link and offer to make one, which uploaded it again as a second public link. It now says it couldn't check, with Try again, and Create link gives the capture's existing link when it has one. The panel also says plainly that anyone with the link can open it and that it keeps working until you turn it off, promises views, comments and reactions only when your plan and Settings include them, and Create link follows Settings, Screenshots & Recording, "Track views, comments and reactions".
- **Screen readers hear the capture card's upload once, not every percent.** The card after a screenshot or recording used to read out each step of the upload, several times a second. It now says "Uploading" once and then how the upload ended, while the bar still shows the percent.
- **The Insights button and link badge find a capture's link inside folders.** A screenshot or recording in a folder on the Captures page said "No link yet" even when it had a link, and a file with a plain name like image.png could show another file's link. Links are now matched by where the file is, and only real capture names are matched to links made elsewhere.
- **Leaving a shared drive takes it off Shared Drives straight away.** Leaving from Manage access said the drive was left, but its row stayed on the page and still opened the drive until you came back later. The list now updates as soon as you leave a drive or folder, or start syncing one, wherever you do it.
- **Clearer words around share links.** Every menu now says "View insights", every upgrade button in Insights says "Upgrade plan", the drive's file count reads "Files:", and a password link no longer offers a Comments switch, since its comments could only be read on the link's page.
- **Insights keep up with the link.** After Create link the panel now shows when the link was made, and a link you revoke in Shared Links while its Insights are open now shows as turned off instead of its old numbers and switches.
- **The free plan says before you turn a link switch off that it's one way.** On the free plan, under a link's Insights, Comments and Reactions switches, a short line now says a switch you turn off can't be turned back on unless you upgrade. It shows in the share dialog and in Link settings in Insights.
- **Insights say plainly when something didn't load.** Offline, the panel kept loading for ever, and a failed request showed its raw technical text or said Insights "aren't available yet". It now says you're offline or that Hippius couldn't be reached, and the numbers, comments, reactions and link settings each offer Try again.
- **Enter on Manage access or Leave in Shared Drives does what it says.** Pressing Enter or Space on a shared drive's Manage access button, or on Leave in its menu, opened the drive instead. Those keys now work on the button you're on, and still open the drive when the row itself is selected.
- **Escape backs out of deleting or blocking a comment.** Pressing Escape while Insights asked whether to delete a comment or block its author closed the whole panel. It now just puts the question away.
- **Screen readers name the page arrows and each drive's menu.** On Drive and Shared Drives, the previous and next page buttons and the three-dot menu on each drive were read out only as "button". They now say "Previous page", "Next page" and "Actions for" the drive's name, and the page you're on is announced as the current page.

### Security

- **Share link addresses stay out of error messages and support logs.** When Insights or a chat preview can't reach Hippius, the message no longer shows the link's address, and logs you attach to a support ticket hide share links and their keys.
- **Hippius's main window can only reach the files you choose.** It can no longer read other files in your home folder or open any file on your computer; files you pick or drop, and files in your synced folders, work as before.
- **"Mentioned you" only shows when a comment really mentions you.** A comment can no longer claim to mention you without your name in its text, and drive and link details are checked before Hippius sends them.

## [0.6.16] - 2026-10-27

See who watched the screenshots, recordings and files you share, read what
they say about them, and choose what each link collects. Shared drives
have a page of their own, the Hippius logo has a fresh look, and this release
carries security updates.

### Added

- **Insights for every screenshot and recording.** Every capture on the Captures page now has an Insights button and a "View insights" item in its menu, and the menu bar window's capture menu has "View insights" too. A capture without a share link opens Insights with a "Create link" button: press it and the link is made and copied, with views, comments and reactions counted where your plan includes them. Links made for a capture in the browser extension, the web app or on another computer now show on its row as well.
- **See when a comment mentions you.** When a viewer tags you with @ in a comment on your share link, the mention is highlighted in Insights, the comment says "Mentioned you", and a "Mentions you" filter shows only those comments. Other people tagged in a comment are highlighted too. Who was tagged stays inside the encrypted comment.
- **Shared Drives has its own place in the sidebar.** One page lists the drives you've shared, marked as yours with who they're shared with, and the drives and folders other people invited you into. Share one of your drives from there, or make a new drive and go straight on to sharing it, and manage who has access or leave a drive from its row. Drives shared with you are no longer listed on the Drive page; find them on Shared Drives.
- **Insights, comments and reactions come with paid Drive plans.** On any paid Drive plan, new share links and captures count views and watch time and let viewers comment and react, all automatically. On the free plan new links start with all three off, and turning any of them on shows an upgrade prompt instead; links that already have one on keep it, and you can always turn it off. In Settings, Screenshots & Recording, "Track views, comments and reactions" shows as a paid feature on the free plan. An Insights button on each capture with a link on the Captures page opens its Insights, and says "Insights off" for a link that isn't counting views. On the free plan Insights still show a link's views and viewers, with the rest behind an upgrade.
- **See who watched your screenshots and recordings.** Insights for a share link show how many times it was opened and by how many people, and on paid plans how much of a recording each viewer watched, where people stopped, and who they are when they commented under a name. Comments viewers leave are listed there too, end-to-end encrypted, and you can delete any of them or block the person who wrote one from commenting and reacting on that link. Insights open with the view count and who watched, then completion, average watch time and comments, a chart of where people stopped with each commenter shown at their moment and the moment most people left, every viewer with how much they watched, and a menu on each comment to block its author or delete it. They also show the link's reactions as bars. Open Insights from Shared Links, a capture on the Captures page, or a capture's card. On paid Drive plans Insights, comments and reactions are on for screenshots and recordings; all three are off for other files; change them per link in the share dialog, or for captures in Settings, Screenshots & Recording. Settings, Notifications lets you choose emails about first views, new comments and a summary. A viewer without a name, or with a name made only of blank or invisible characters, shows as Anonymous viewer. Names can no longer use hidden characters to show their letters backwards. A comment or name holding a broken character, which older versions of the web app could save, shows a replacement mark (�) in its place, as on the web.
- **See who watched your links.** A share link's Insights show how many times
  it was opened and by how many people. For a recording they also show how
  much each viewer watched, the average watch time, how many watched to the
  end, and a chart of where people stopped, with the moment most people left.
  Open Insights from Shared Links, from the Insights button on a capture on the
  Captures page, or from the card that appears after a screenshot or recording.
- **Comments and reactions.** People who open your link can leave a comment
  and react to it. Comments are end-to-end encrypted and are listed in the
  link's Insights, with its reactions shown as bars. You can delete any
  comment, or block the person who wrote it from commenting and reacting on
  that link.
- **Choose what each link collects.** The share dialog has Insights, Comments
  and Reactions switches for every file link. On paid Drive plans, new
  screenshot and recording links start with all three on, and other files
  start with them off. On the free plan new links start with all three off,
  and turning one on asks you to upgrade; on the free plan Insights still show
  a link's views and viewers, and the blurred preview behind the upgrade prompt
  is labelled Sample data. Links that already have one on keep it, and you
  can always turn it off. For new captures, use "Track views, comments and
  reactions" in Settings, Screenshots & Recording.
- **Emails about your links.** Settings, Notifications lets you get an email
  when one of your links is opened for the first time, when people comment,
  and a daily or weekly summary of views and comments.
- **Share a drive, or make a new one to share.** "Share a drive" sits at the
  top of the Shared Drives page; pick one of your drives, or choose "New
  drive" beside the search. Name it and it is made on Hippius straight away,
  without syncing a folder, and you go straight on to choosing who to share
  it with. It shows as not synced on this computer, and you can sync it to a
  folder later from its menu. On a plan without sharing, Share a drive says it
  comes with Plus and takes you to upgrade; drives other people share with you
  open as usual on any plan.

### Changed

- **Shared Drives is easier to scan.** Your drives and the ones shared with you are now one list, with tabs to show just one kind when you have both, and the total size and number of files for what you are looking at. "Share a drive" now sits at the top of the page, and choosing a drive to share offers "New drive" beside the search, with the list scrolling cleanly beside its scrollbar instead of under it.
- **Shared Drives explains itself when there's nothing to show, and pages by ten.** The list shows 10 drives a page, with no page numbers when 10 or fewer fit. The tabs stay put once anything is shared, and an empty tab says what belongs there: drives other people invite you into, or a way to share one of your own. On a plan without sharing, Share a drive says it comes with Plus and takes you to upgrade, while drives other people share with you still open as usual, on any plan. If the list can't load, for example while you're offline, it says so with Try again instead of saying nothing is shared, and loads again by itself once you're back online.
- **The Drive page shows ten drives a page.** Now that drives shared with you are on Shared Drives, your own drives list 10 a page instead of 8, with no page numbers when 10 or fewer fit.
- **Insights open in a side panel.** A share link's Insights now open in a panel on the right, like file details, instead of a window over the page, so the page stays in view. The views, completion and how many comments and reactions a link has stay at the top, with Comments, Viewers and Reactions tabs below that scroll on their own, so a link with twenty or more comments stays easy to read: long comments and replies fold away until you open them, comments sort newest or oldest first, and more load as you go. The link's Insights, Comments and Reactions switches sit behind the gear at the top, and small labels under the file name show which are on and which are off. Long names are shortened in the middle so they fit, with the full name on hover. A link nobody has opened yet shows one short note. Press Escape to close it.
- **The Hippius logo has a fresh look.** The name and logo at the top of the
  window, on the sign-in screens, in the menu bar window and in the update
  dialog use the flat Hippius mark, with the name in black, or white in dark
  mode.

### Fixed

- **Back inside a shared drive takes you back to Shared Drives.** A drive you open from Shared Drives now stays there: the path at the top reads Shared Drives, then the drive, then each folder you open, and every step takes you back to that level. Back from the drive returns to the Shared Drives list, on the tab you left it on, instead of the Drive page. Shared Drives stays selected in the sidebar, and the path stays right after the window reloads.
- **Comments from people who signed in with an access key show a short address, not the whole wallet address.** Insights used to show their name as "user_" followed by the full address; it now reads as the address's first and last characters, like 5dsqam…sk63. Names people chose are shown as they are.
- **The free plan's Insights preview says it is sample data.** The blurred preview behind the upgrade prompt is labelled Sample data and uses sample names, and for a screenshot or other picture it talks about who viewed it, without watch time or a chart of where people stopped.
- **New drive in Share a drive no longer asks you to sync a folder.** Name the drive and it is made on Hippius straight away, then you choose who to share it with, the same as on the web. It shows as not synced on this computer, and you can sync it to a folder later from its menu.

### Security

- **Signing in with your recovery phrase uses an updated signing library that fixes a timing weakness.**
- **A compression library Hippius uses is updated.** It fixes four security
  issues reported in it.

## [0.6.15] - 2026-10-23

The free plan's recording count now includes every recording in your
captures folder, whatever the folder is called.

### Fixed

- **The free plan's recording count includes every recording in your captures folder, whatever the folder is called.** Recordings in the default hippius-captures folder, in a folder you picked, or in a folder inside another drive were left out, so the count could say you had used fewer of your 25 free recordings than you had.

## [0.6.14] - 2026-10-23

Signing in with your recovery phrase keeps working when Hippius starts
checking the whole wallet.

### Security

- **Signing in with your recovery phrase now proves the whole wallet is yours.** Hippius checks this so nobody else can claim your wallet's account, and will soon require it, so update before then to keep signing in from the app.
- **Secure connections no longer trust distrusted emSign certificates.**
  Hippius now refuses connections that rely on certain emSign certificate
  authorities, which have been distrusted.

## [0.6.13] - 2026-10-15

The capture bar and the recording controls now show what each button does
as soon as you point at it.

### Fixed

- **The recording controls name their buttons when you point at them.** While you record, pointing at the microphone, camera, pause, restart, stop or delete button now shows what it does straight away, without clicking first, and Stop shows the shortcut that stops the recording. The app you are recording keeps the keyboard, the labels never appear in the recording, and the camera's own controls and the card that appears after a capture name their buttons the same way. On Linux, where the controls show in the recording, they stay without labels.
- **The capture bar's tooltips show as soon as the bar opens.** Pointing at the bar's buttons could show nothing until you clicked the bar once, for example with more than one display, or on a Mac after a click landed in another app while you were choosing. The labels now show straight away, Escape, Return and Space work on the bar from the start, and on a Mac the app you were using stays in front while you choose.

## [0.6.12] - 2026-10-15

New folder and invite links no longer carry the key to your drive, and older
ones can be swapped for a new link from Shared Links or Manage access. Record
now comes before Screenshot wherever the two sit together, and the menu bar
window shows the Hippius name. Large uploads also cope better with a dropped connection, and the
card after a screenshot or recording no longer starts its wait over.

### Changed

- **The menu bar window says it is Hippius.** The name now sits next to the logo at the top, in light and dark mode, so the window is easy to tell apart from other apps'.
- **Record comes first.** Record now sits before Screenshot in the menu bar window, in the capture bar, among the shortcuts in Settings, and in the Record and Screenshot buttons on the Drive, Overview and Captures pages. Your keyboard shortcuts stay the same.

### Fixed

- **The capture bar's tooltips are easy to read.** Pointing at a button in the capture bar, such as Record entire screen, now shows its name straight away in a label above the bar, instead of a system tooltip that came late and sat behind the bar. Moving through the bar with the keyboard shows the same labels, and a choice you can't use says why.
- **The card after a screenshot or recording no longer starts its wait over.** Pointing at it still keeps it open, and when you move away it closes once the time it had left runs out, its bar carrying on from where it stopped. On Windows and Linux, moving through its buttons with the keyboard holds it the same way.
- **Large uploads no longer show an error when the connection drops after Hippius has already saved the file.** This covers files you add to a folder you don't sync on this computer, and failed uploads there now say what went wrong in plain words.
- **Failed uploads say what went wrong in plain words.** An upload to a folder
  you don't sync on this computer that does fail now shows Hippius's own
  message, such as "Couldn't reach the server", instead of a technical error.
- **A rare repeating sync error is gone.** If a large file was uploading while
  a folder rename or delete on another device moved it, Hippius could resend it
  to the old folder or fail on that file at every later sync. It now skips that
  one upload and carries on.

### Security

- **New invite links no longer contain the key to your drive.** Once Hippius turns this on, a drive or folder invite link holds a key of its own, and Hippius hands over the drive's key only to someone signed in who can still join, so a leaked invite link is useless after it is revoked or used up. Older invite links are marked "Old invite link" in Manage access, and Replace swaps one for a new link with the same access and turns the old one off.
- **New folder links no longer contain the key to your whole drive.** Once Hippius turns this on, a folder link holds a key of its own, so a link that was forwarded or leaked stops working for good when you revoke it, unless someone had already opened it. Older folder links are marked "Old link" in Shared Links, and Reshare swaps one for a new link to the same folder (with a new password if it had one) and turns the old one off.

## [0.6.11] - 2026-10-13

Choosing where your screenshots and recordings are saved now does what you
expect.

### Changed

- **Your captures go in the folder you pick.** When you choose where screenshots and recordings are saved, Hippius uses that folder as it is instead of making a "Hippius Captures" folder inside it, and a folder inside your main drive works too: captures are then saved there, in that drive. The suggested folder is now called hippius-captures. If you pick your home folder, Documents, Desktop or the top of a drive, Hippius makes a hippius-captures folder inside it and shows you the exact folder before you confirm.
- **A folder inside your main drive works.** Pick a folder in your synced
  drive and your captures are saved there, in that drive.
- **A simpler default name.** The suggested folder is now called
  hippius-captures, in Documents.
- **No surprises with big folders.** If you pick your home folder, Documents,
  Desktop, Downloads or the top of a drive, Hippius makes a hippius-captures
  folder inside it and shows you the exact folder before you confirm.

## [0.6.10] - 2026-10-13

Share links now show a real preview when you paste them into a chat, and
screen recording on Linux installs everything it needs.

### Added

- **Share links show a preview in chats.** Paste a screenshot's link into Discord, Slack or another chat app and it shows the screenshot itself; a recording's link shows its first frame with a play button and its length. It is on for screenshots and recordings and can be turned on for other pictures and videos in the share dialog. The preview picture and file name aren't encrypted, so links with a password never get one, and you can turn previews off for captures in Settings, Screenshots & Recording.

### Changed

- **On Linux, installing Hippius brings the video plugins every recording needs.** The .deb now installs GStreamer's base, good and bad plugins with Hippius, so screen recording works even when the package is installed on its own or without recommended packages.

## [0.6.9] - 2026-10-13

Screenshots and screen recording are here for everyone, on Mac, Windows and
Linux. Capture an area, a window or your whole screen, and it lands in your
drive with a share link ready to paste.

### Added

- **Screenshots and screen recording are available to everyone on Mac, Windows and Linux.** Capture an area, a window or your whole screen, and it lands in your drive with a share link ready to paste.
- **Free plan screenshots and recordings carry a small Hippius watermark.** It sits in the bottom-right corner and stays on the file when you share or download it. Paid plans have no watermark.
- **The free plan includes 25 screen recordings.** Every video in your captures drives counts, whatever it is called and whichever folder it is in, including ones made on the web or on another computer, and moving your captures folder does not start the count again. Once you have 25, Hippius tells you before you start recording, so nothing you record is held back; upgrade, or delete an older recording to make room. Screenshots and sharing stay unlimited.
- **A capture's card says who can open its link.** Capture links are public and never expire, and the card now says so. Manage link in its More menu opens the link in Shared Links, where you can change it.
- **The capture bar tells the free plan what to expect.** Before you capture, a short line says free captures carry a small Hippius watermark, recordings stop at 5 minutes, and how many of your 25 free recordings you have used. The Captures page shows the count too.
- **Edit a picture straight from the viewer.** An Edit button sits next to Share, Download and Delete when you open a PNG or JPEG in your drives, and opens it in the screenshot editor.
- **Edit pictures in your remote folders.** Edit image now works on PNG and
  JPEG files that are only on Hippius, not just ones synced to this computer.
  Save a copy adds an edited copy beside the original; Replace updates it.
- **A keyboard shortcut for screen recording.** Press Option-Shift-Command-2 (Ctrl+Alt+Shift+2 on Windows and Linux) from any app to open the capture bar ready to record, and press it again to stop. Change it or turn it off in Settings.
- **Screenshots & Recording settings in one place.** Both shortcuts, where captures are saved, what happens after a capture and the recording countdown now have their own tab in Settings.
- **Open a file straight from the menu bar.** Click a screenshot, recording or any file you can preview in the menu bar list and it opens in the Hippius viewer, ready to flip through the rest of that list.
- **A menu in the menu bar window.** The three dots at the top right show your balance with Top up, your plan and how much of it you use, and take you to Hippius, your captures folder, Settings, Help & Support or Quit, with keyboard shortcuts.
- **Mute your microphone during a screen recording.** The recording carries on and stays in sync; it is silent until you unmute. On a Mac.
- **Switch microphone or camera during a screen recording.** Pick another one from the recording controls without stopping. On a Mac; camera switching works on Windows too.
- **Change the camera bubble's size during a screen recording.** Small, large or full size, and the saved video changes with it. On a Mac and Windows.
- **Controls on the camera bubble while you record.** Point at the bubble to change its size or pause and resume the recording right there. The controls never show up in the video. On a Mac and Windows.
- **Annotate from the menu bar.** Choose Annotate an image from the Screenshot tile's menu to open any picture in the screenshot editor, or press Edit on a screenshot in the list. A picture from outside your drives is saved as a new screenshot with its own link, and your original is left as it was. On a Mac and Windows.
- **Deleting a file or folder reminds you about its share links.** The confirmation now says that share links made from it keep working, and that you can turn them off in Shared Links.
- **A capture that could not upload is offered again after a restart.** Its card comes back when you open Hippius, with Retry (or Upgrade when your storage is full), instead of the capture sitting forgotten on your computer.
- **Capture shortcuts set in your desktop's own keyboard settings work when Hippius is closed.** Hippius starts and opens the screenshot or recording as soon as you are signed in. On Linux.
- **Captures in the sidebar.** Your screenshots and recordings, shown like any
  drive: search, filters, pages, list or cards, and every file action.
- **Mark up a screenshot before you share it.** Crop it, blur or pixelate
  anything private, and add arrows, shapes, text, highlights and numbered
  steps, from the capture card or a picture's menu in Drive. A capture's link
  is replaced when you save, so the unedited picture is no longer shared.
- **Screenshots on Linux (internal builds first).** On an X11 desktop the
  capture bar works as it does on a Mac or Windows: drag an area, click a
  window or a screen, or pick one from the live previews. On Wayland
  (Ubuntu, Fedora and KDE's default) Screenshot opens your desktop's own
  screenshot tool, where you choose an area, a window or a screen; the
  picture then lands in your drive with a link copied, and nothing is left
  behind in your Pictures folder.
- **Record your screen on Linux (internal builds first).** On X11 record a
  whole screen, a window or an area from the capture bar; on Wayland a small
  panel holds the same sources and options, and your desktop's own
  screen-sharing dialog picks the screen or window (with one display it
  remembers the choice). Your microphone and your computer's sound go into
  one soundtrack, with pause and resume, the camera bubble filmed with the
  screen (or the camera on its own on X11), and a live microphone level. If
  your system lacks the video codecs, Record says which packages to install.
- **The capture shortcut and the tray on Linux (internal builds first).**
  On X11, Ctrl+Shift+2 (or the keys you choose in Settings) opens the
  capture bar from any app. On Wayland, KDE Plasma and GNOME 48 or later add
  the shortcut through your desktop, which may ask you to confirm it; on
  other desktops Settings gives you the command to bind in your keyboard
  settings, and on GNOME adds it for you. While recording, the tray icon
  shows a red dot (amber when paused) and its menu has Stop, Pause and the
  recording controls.
- **Recording on Linux feels more like a Mac (internal builds first).** On
  Wayland the countdown runs after you pick what to share, in the recording
  controls, with Start now to skip it. The controls stay a small dot and
  timer until you point at them, since Linux films them in screen
  recordings, and they move out of the way of an area you record. On X11 a
  recording of one window now includes the camera bubble, and a system
  missing video codecs is told exactly which packages to install. Fedora
  testers get an .rpm package.
- **Record an area, or just your camera, on Wayland (internal builds
  first).** After you pick a screen in your desktop's sharing dialog, Hippius
  shows that screen so you can drag the area to record, sharp on high
  resolution and scaled displays. Camera only now works on Wayland too: turn
  the screen off in the capture panel and Record captures your camera with
  your microphone and sound, no sharing dialog needed.
- **Record your screen on Windows (test builds first).** Record a whole
  screen, one window or an area, with your microphone, your computer's sound
  or both in one soundtrack, pause and resume, and the camera bubble or the
  camera on its own. It reaches beta once it has been checked on real
  Windows PCs.
- **More of the Mac recording experience on Windows (test builds first).**
  The microphone level meter in the capture bar moves as you speak; the
  camera menu lists every camera, including a phone connected through Phone
  Link; the camera bubble now appears in recordings of a single window; on
  Windows 11, "Record system audio" leaves out Hippius's own sounds; the
  taskbar icon shows a red dot while recording (amber when paused); and the
  recording controls say so if your microphone is unplugged mid-recording,
  while the recording carries on.
- **Hippius tells you when Windows is blocking your camera or microphone.**
  The capture bar says so under the camera or microphone and has an Open
  Settings button that goes straight to the right privacy page.
- **Choose whether a recording includes your computer's sound (Mac).** The
  capture bar's Options menu has "Record system audio", off by default so
  your voice is not recorded twice through the speakers; turn it on to
  record a video or a call together with your narration.
- **Take a screenshot or record your screen straight into Hippius.** Press
  ⇧⌘2 (Ctrl+Shift+2 on Windows) from any app, or use Capture on the Drive page
  or the menu bar icon, and a capture bar like macOS's own appears: capture or
  record the whole screen, one window or an area you can resize. Options set
  the drive, a 5 or 10 second timer, the microphone and mouse-click rings, and
  the bar remembers your last area and mode. Change or turn off the shortcut in
  Settings, Sync & Storage.
- **See your capture upload, and jump to it.** A preview card slides into the
  corner with the upload's progress, then whether the public link was copied.
  Show in folder opens the drive's Captures folder, where the file is shown
  arriving; the upload is also in the sync widget and the menu bar popover. If
  an upload fails, Retry sends the same file again and Discard throws it away;
  when your storage is full, Upgrade opens the plans in Hippius.
- **Recording controls you can always reach (Mac).** A countdown starts every
  recording: 3 seconds unless you pick none or 5 in Options, and clicking the
  number or pressing Return starts at once. A small pill shows the time, the
  microphone, pause, restart, stop and discard, and the menu bar shows the time
  too: click the Hippius icon to bring the controls back. Needs macOS 13+, with the microphone and click rings on macOS 15+.
  Screenshots work on Mac and Windows; Windows recording follows later.
  Available in internal builds first.
- **Sharp recordings that keep what you recorded (Mac).** Recordings are
  saved at your screen's full resolution, so text stays crisp on Retina
  displays, at a file size you can still share. Pausing leaves no frozen gap
  and the sound stays in step with the picture. If a recording stops by
  itself, for example because a display was unplugged or the recorded window
  closed, what was recorded is saved and shared as usual.
- **Show your face while you record, like Loom (Mac).** Above the capture bar,
  switch the screen, camera and microphone on or off and pick which camera and
  microphone, with a level meter that shows the microphone hears you. The
  camera appears as a round bubble you can drag anywhere; before you record,
  hover it (or Tab to it) to make it small, large or full size, or to turn it
  off, and those controls never appear in the video. With the screen turned
  off, the camera records on its own.
- **Choose exactly what to share from a list.** Choose window… or Choose
  screen… on the capture bar opens a Window and an Entire screen tab with a
  live picture of every window and screen, the way video calls ask, so you can
  pick a window hidden behind others. The frontmost window is picked, so
  Return shares it, and the arrow keys move through the list.
- **Captures save straight into your synced drive folder.** When the capture
  drive is synced on this Mac, the file lands in its Captures folder at once and
  syncs from there, so it shows up once in the sync queue instead of twice, and
  the preview card no longer sits under the Dock.
- **A quicker, easier capture card.** It appears as soon as a screenshot is
  taken, its buttons work on the first click, clicking the picture opens the
  folder, and it stays for 10 seconds, or for as long as the pointer is on it.
- **Capture sits with the upload buttons** on the Drive page, and its menu
  shows the shortcut as clear, readable keys.
- **Press the capture shortcut again to stop.** A second press stops the
  recording, or closes the capture bar while you are still choosing. Signed
  out, it brings Hippius forward so you can sign in.
- **You decide what happens to the link.** Captures still copy a public link
  by default, and the card now says so. Turn it off to only file the capture;
  the card can make a link later, revoke one, or show the file in Finder or
  Explorer when the drive is synced on this computer.
- **Restart a take without starting over (Mac).** Restart on the recording
  controls throws the current take away and records the same area, window or
  screen again. The camera bubble sits inside the area you are recording so it
  is always in the video, and the camera row says when a window recording will
  not include it.
- **A recording is never thrown away by a stray key (Mac).** Escape does
  nothing on the recording controls, and discarding or restarting a recording
  of five seconds or more asks first. The controls can be dragged out of the
  way.
- **The capture bar works from the keyboard and with a screen reader.**
  Escape closes an open menu before it closes the bar, Return on a focused
  button presses that button, the arrow keys nudge a drawn area (Shift for
  bigger steps), and the countdown and hints are read aloud.
- **The capture card fits in every state**, a failed upload included, and
  Show in folder opens the folder every time, even a Captures folder the
  capture has just created. A capture saved into a synced drive is shown
  arriving in its folder as well.
- **Capture is easier to find and name.** The Drive menu and the bar use the
  same words ("Capture an area",
  "Capture a window", "Capture entire screen"), and the shortcut setting shows
  the keys as you hold them and says when a key cannot be used.
- **Capture windows open with less to load**, so the bar appears sooner.
- **Allowing screen recording takes one click (Mac).** Open System Settings
  shows macOS's own prompt the first time and the right settings pane after
  that, named the way your version of macOS names it.
- **The capture bar's hints, the camera's controls and the countdown sit on a
  dark backing**, so they stay readable over a light screen.
- **Record with your camera and microphone.** Show your face in a bubble while
  you record, pause and resume, mute or switch microphone, resize the bubble,
  and restart a take without starting over. On a Mac you can also record your
  computer's sound.
- **Captures have a drive of their own.** Everything you capture goes to your
  Hippius Captures drive, and a Captures page in the sidebar lists them.
- **A share link, ready to paste.** Each capture gets a link copied for you.
  Anyone with it can view the capture in their browser, and the link never
  expires; the capture's card says so, and Manage link opens it in Shared
  Links. Recordings start playing straight away from the link.
- **The free plan includes screenshots and recording.** Free captures carry a
  small Hippius watermark, recordings stop at 5 minutes, and the free plan
  includes 25 recordings; the capture bar shows how many you have used before
  you start. Paid plans have none of these limits. Every video in your
  Hippius Captures drive counts toward the 25, whatever it is called, so
  renaming a recording does not free a slot.

### Changed

- **Captures check your plan before they start.** The capture bar says "Checking your plan…" for a moment, and if your plan can't be checked (you're offline, say) it tells you and offers Retry instead of capturing. An account with no Drive storage is told straight away and offered a plan.
- **Screen readers read what a dialog says when it opens,** not only its title, in confirmation dialogs and the screenshot editor's save dialog.
- **Screen recordings on the Free plan stop at 5 minutes.** The recording is saved, uploaded and shared as usual, the timer shows the time left in the last minute, and an Upgrade button is right there for longer recordings. Paid plans have no limit, and paused time does not count.
- **Screen recordings are about half the size, so they upload and share faster.** Text stays just as sharp; a 10-minute recording is now at most about 375 MB at 1080p, where it could be about 1 GB before.
- **Screen recordings start playing straight away from a share link.** Recordings made on a Mac are now saved so a player can start from the first part of the file. Before, the browser had to download the whole recording before the first frame showed.
- **A clearer Screenshots & Recording settings page.** The two shortcuts are
  shown as large keys at the top, the capture folder can be opened from the
  page, and the other choices are laid out as cards you can scan at a glance.
- **The screenshot editor opens inside the Hippius window and keeps your original.** It covers the page you were on with the picture front and centre and one toolbar, and Save now offers to keep a copy beside the original (the default) or replace it; you can set your choice in Settings.
- **A tidier menu bar window.** Screenshot, Record and Upload sit side by side at the top (drop files on the window to upload them), your captures and all your files are a tab apart, sync status is one short line, and every file shows a small picture of itself with Copy link and Edit a hover away.
- **The screenshot shortcut takes a screenshot in one step.** Press the
  capture shortcut (Cmd+Shift+2 on a Mac), drag over any part of the screen
  and let go: the screenshot is saved and its link copied straight away, with
  no bar to click through. Hold Space to move the area while dragging, or
  press Esc to cancel. The Screenshot and Record buttons still open the
  capture bar.
- **Captures get a drive of their own.** Your first screenshot or recording
  asks once where to keep your captures, a Hippius Captures folder in Documents
  unless you pick another place, and backs it up as its own drive. The capture
  you just took is kept safe while you decide. Captures you took before stay
  where they are. Move the folder any time in Settings.
- **Screenshot and Record from the menu bar.** Click the Hippius icon, then
  Screenshot or Record under the search field, and the capture starts on any
  screen, with the share link copied when it is done. The arrow beside each
  picks an area, a window or the entire screen, or the drive captures go to.
- **Screenshot and Record are one click away in Drive.** The Capture menu is
  now two buttons, Screenshot and Record, on the Drive page and inside every
  drive (including drives shared with you). Each opens its own menu: capture
  an area, a window or the entire screen, open the capture bar, or choose
  which drive captures go to. On a narrow window they shrink to icons.
- **Capturing a window or a whole screen is a single click, like on a Mac.**
  The pointer turns into a camera, the window under it lights up with its
  name, and clicking takes it; for the entire screen, click the display you
  want. Press Space to switch between picking a window and dragging an area.

### Fixed

- **Recordings and screenshots are no longer lost when something goes wrong.** A recording that does not stop cleanly is kept and uploaded instead of thrown away. A capture that fails to upload after you closed its card, or that was still recording or uploading when Hippius quit, comes back with Retry on your next capture or the next time you open Hippius. If your Captures folder was moved or deleted, Hippius asks you to choose it again instead of making a new empty one, so earlier captures are never removed from your drive.
- **Screen recording on Linux works again on Ubuntu and other GNOME desktops.** Recordings no longer stop the moment you press Record or fail when you stop them, the area you draw lines up with your screen on scaled displays, and the camera is not asked for again each time the bubble opens.
- **Videos that keep stopping in the Linux viewer can open in your video player.** If a video in the Hippius viewer on Linux keeps stopping to load, Hippius offers to open it in your video player, and a stalled video now picks up where it stopped instead of starting over.
- **Screenshots on Linux with Wayland take one step again.** Screenshot opens your desktop's own screenshot tool straight away, where you choose an area, a window or a whole screen, and Hippius uploads the result like any other capture. You are no longer shown the Hippius capture bar first and then asked by GNOME to share a picture of your whole screen. The Screenshot menu says how it works on your desktop.
- **The camera and microphone menus show on the Linux recording bar.** On Wayland they opened behind the bar's buttons; they now open over them, where you can pick a device.
- **Videos play in the viewer on Linux.** Screen recordings and other videos in your drives now play inside Hippius on Linux instead of showing a black screen. If your system is missing the video decoder, the viewer tells you which package to install and still lets you open the video in your own player.
- **The camera bubble says why the camera did not start.** If the camera is not allowed, missing, busy or sends no picture, the bubble says which and what to do, instead of only "Camera unavailable".
- **Recording on Linux no longer closes Hippius.** Closing the Hippius window while a capture is under way (for example from the dock) now hides it and keeps the recording going, and the app no longer freezes while it first checks what your system can record.
- **The camera bubble shows your camera on Ubuntu 22.04 and similar Linux systems.** It used to stay on its placeholder there; if a camera still cannot start, the bubble now says so instead of waiting for ever.
- **Linux: a tidier recording bar, and the dock opens Hippius mid-recording.** On Wayland the recording bar is now just the bar, not a large dark box around it, and clicking Hippius in the dock or picking it in Alt+Tab while recording brings the app back.
- **The recording controls show again while you record** (macOS). Stop, the timer, mute and the menus were missing, leaving only the camera bubble and the menu bar.
- **Command-comma opens Settings from the main window** (Ctrl+comma on Windows and Linux), not only from the menu bar window.
- **The recording controls stay still when you open the microphone or camera menu.** The bar no longer jumps up for a moment before the menu appears.
- **The capture card no longer waits for the rest of your sync.** When other files were still syncing, the card could keep saying "waiting for sync" even though the capture's link was ready and already opened. It now says Uploaded as soon as the link works, and shows progress only while the capture itself is uploading. If the link can't be made on the first try (a dropped connection), Hippius tries again, and if it still fails the card stays open with Create link instead of sliding away.
- **Files in Recent Files open right after they upload.** A file you just
  uploaded used to say it couldn't be previewed until you left the page and
  came back, and after a big upload some older files stayed stuck at the top
  of the list.
- **Blur in the screenshot editor now hides text.** Blurred text, even large
  or bold, can no longer be read through the blur.
- **Shapes in the screenshot editor can be moved and resized after you draw
  them.** Drag a selected arrow, box or blur by its middle to move it, or by a
  corner or end to resize it, without switching to the select tool.
- **The menu bar window shows your balance and plan.** An empty balance read as "---" instead of $0.00, and the plan in the "..." menu kept loading and never appeared. Both now show, and if the plan can't be loaded the menu says so.
- **Save is always visible in the screenshot editor.** On a wide window the toolbar covered Save and Copy image; they now sit in their own top bar, clear of the Mac's window buttons, and Save offers Save copy or Replace original.
- **Upload in the menu bar window opens the upload dialog.** It brings Hippius forward with the Upload File dialog open on the page you were on, instead of only switching to Drive.
- **The camera options in the recording controls now appear as soon as a recording starts.** You can change the camera bubble's size or switch to another camera (your iPhone too) mid-recording, and pointing at the bubble no longer shows a pause button that did nothing and ended up in the video.
- **Drag anywhere outside the area to start a new one.** When choosing an
  area for a screenshot or recording, the first drag outside the current area
  now draws a fresh one on a Mac, instead of doing nothing until you clicked
  again.
- **The capture bar follows you to another screen.** With more than one display, move the pointer to another screen while choosing what to capture and the bar moves there with you, as the Mac's own screenshot bar does.
- **Hippius can be opened during a screen recording.** Clicking its Dock
  icon or switching to it with Cmd+Tab now brings the app up while you
  record.
- **Hippius's capture tools show up when you share your screen in a video
  call.** The recording controls, the capture card and the menu bar panel
  now appear in Google Meet, Zoom and similar screen sharing on a Mac, so
  they can be demoed, and are still left out of your own Hippius recordings.
- **Return takes the capture as soon as the capture bar appears.** Pressing
  it the moment the bar or the "Choose what to share" list showed up could be
  ignored.
- **Recording an area on Linux starts with an area already selected.** The
  first time it is a box in the middle of the screen; after that, the last
  area you recorded, ready to confirm or adjust.
- **On Linux, the recording controls stay out of the area being recorded**
  where the desktop allows it, instead of floating in the middle of it.
- **On Linux, the recording controls and camera bubble count as part of
  Hippius** in the app switcher, instead of showing up as separate apps.
- **Stop, Pause and Show recording controls work from the tray menu on
  Linux.**
- **The menu bar popover opens under its icon again, recording or not.** It
  no longer does nothing while a recording runs, vanishes the moment it
  opens, or hides behind a capture's preview card.
- **Camera and microphone now record together.** With both turned on, the
  camera bubble no longer goes black and the microphone no longer drops out,
  however many times you switch either one off and on before recording. The
  bubble also shows a soft placeholder while the camera starts, instead of a
  black circle.
- **Your iPhone microphone now shows up when you record.** The camera and
  microphone lists in the capture bar update by themselves as devices come and
  go, so an iPhone nearby, a USB microphone or a headset appears without
  reopening the menu. If your iPhone is not listed yet, the menu says what to
  check.
- **Your voice is heard when a recording is played from its share link
  (Mac).** A recording now has one sound track with your microphone in it
  (and the computer's sound when you ask for it), a little louder than
  before, so browsers and video players no longer play a silent track
  instead of your voice.
- **The camera bubble is in every recording that shows it (Mac).** Recording
  a single window now includes the bubble, and pressing Record moves the
  bubble inside the window or area you chose if it was outside it.
- **The camera bubble is easier to resize.** At full size its button now
  says "Exit full size" and takes it back to the size it had (Escape does the
  same), each size button names itself when you point at it, and the bubble
  no longer shows a backwards play symbol before the camera starts.
- **The camera bubble is a true circle.** At the small and large sizes it was
  drawn as a stretched oval, on screen and in the video; it is now round,
  with your picture filling it.
- **Recordings get the right picture on their card (Mac).** The preview card
  now shows a frame from the recording itself, so a camera-only recording has
  a picture and a screen recording shows the camera bubble, as the video does.
- **Recordings get the right picture on their card on Windows and Linux
  too.** The card shows a frame from the recording itself, camera bubble
  included, and a recording made on a Wayland desktop now has a picture at
  all.
- **Camera and microphone menus keep up on Windows and Linux.** A USB
  microphone, headset or camera plugged in while the capture bar is open
  shows up in its menu without reopening it, and an unplugged one goes away.
- **Screen recording permission no longer gets stuck (Mac).** Allow always
  adds Hippius to macOS's Screen Recording list, so you never have to add it
  by hand, and Relaunch Hippius picks the permission up. If macOS still says
  no after the relaunch, the dialog explains why and Allow again clears the
  old entry for you.
- **Your iPhone and other external cameras and microphones show up when you
  record.** The Camera and Microphone menus in the capture bar now list an
  iPhone nearby (as a Continuity Camera and microphone), USB webcams and
  headsets, and update when one is connected or wakes up.
- **Window screenshots on Windows come out whole.** Capturing the window of
  an older app on a scaled display (125 % or 150 %) no longer gives only its
  top-left corner with black around it.
- **Screenshots on older Windows 10 never show the capture overlay.** Where
  Windows cannot hide Hippius's selection screen from a screenshot, the
  overlay and the preview card now step aside before the picture is taken.
- **Windows' own screenshot keys stay Windows'.** Settings no longer accepts
  Print Screen, Win+Shift+S or the Game Bar keys as the capture shortcut, and
  says why.
- **A capture that does not upload is never lost.** Its card comes back with
  your next capture until you retry or discard it, and the message says what
  went wrong in plain words: you are offline, or your storage is full.
  Empty leftovers from a capture are cleared later; a saved capture never is.
- **Recording checks there is room first.** With less than 2 GB free it says
  so before recording, instead of failing at the end.
- **Recording no longer pulls Hippius in front of what you are recording**,
  and typing goes back to the app you were in once the capture bar closes.
- **You can start a new capture while the last one uploads**, and a capture
  sent to a paused drive uploads instead of waiting for sync to resume.
- **Cancelling while a recording starts really stops it**, stopping a camera
  only recording saves it properly, and a capture bar that could not open no
  longer leaves the camera on screen.
- **A capture copied to a drive on another disk never leaves a half-written
  file**, and never replaces a file of the same name.
- **The capture bar follows your displays.** Unplugging one closes its part of
  the bar and forgets an area drawn on it; the camera stage no longer covers
  the bar on a small screen.
- **A failed capture upload is reported once**, on its card, instead of on the
  card and in a pop-up in Hippius as well.
- **The recording time leaves the menu bar as soon as you stop.** It could
  stay there, frozen, after the recording was saved, and the Hippius icon
  stopped opening its menu. Clicking the icon while recording now brings the
  recording controls back instead of stopping at once.
- **Show in folder points out the file.** From a capture's card or the sync
  queue, the folder opens on the page that holds the file, scrolls to it and
  highlights it for a few seconds, even in a folder of dozens of files.
- **When recording is not available, Hippius says why.** On a Mac whose copy
  of Hippius was built without screen recording, or that runs a macOS older
  than 13, the Record options stay on the capture bar, the Record button and
  in Settings, greyed out with the reason, instead of disappearing and
  leaving only screenshots.
- **The capture card moves on as soon as your capture is in the drive.** It
  could sit on "Preparing upload" while the sync queue already showed the
  file synced. It now follows the upload, says Uploaded once it lands, and
  waits for the link before it slides away.
- **The capture card's buttons stay on one line.** Show in folder and Copy
  link sit side by side, and Show in Finder and Revoke link are in the More
  menu.
- **Screenshot and Record are on Overview too**, in the Recent Files toolbar
  beside Folder and File, where they sit on the Drive page.
- **Settings says when the capture shortcut is not working**, and when
  another copy of Hippius is holding it.
- **A capture is never lost.** A capture that could not upload is kept, comes
  back with Retry after a restart, and is offered again if Hippius closed
  mid-recording or mid-upload. If stopping a recording fails, what was
  recorded is kept.
- **A moved or deleted Captures folder is never recreated.** Hippius asks you
  to choose the folder again, so older captures are not removed from your
  drive.

### Notes

- **Windows:** the installer is not code signed yet, so Windows may show a
  SmartScreen warning when you install it. Choose More info, then Run anyway.

## [0.6.8] - 2026-10-12

### Fixed

- **Uploads, syncing and share links are reliable again.** Fixed an issue that could make them unavailable on some accounts.

## [0.6.7] - 2026-10-06

Folders sync on the Free plan, and Hippius is more careful with your
files: it asks before a sudden mass delete, says exactly why a file can't
sync, and no longer fills your disk with uploads that keep failing.

### Added

- **A drive that is suddenly empty on Hippius asks before anything here is
  deleted.** If Hippius has no files for a drive this computer still has
  files in, the drive stops syncing and a banner and one notification
  explain it. Keep my files changes nothing; if you own the drive and
  emptied it on purpose, you can confirm twice to remove the files here too.
  Members of a shared drive keep their copies.
- **Every upload in the menu bar window has its own menu.** Click the three
  dots or right click a file to view, download, share, rename or delete it,
  or find it in Hippius or on your computer, without opening Drive first.
- **Quick buttons appear when you point at an upload in the menu bar window.**
  Copy a file's link in one click (a link is made if it has none), jump to
  its folder in Hippius, or take a look at it.
- **Large deletes wait for you to decide.** When most of a drive suddenly
  looks deleted, for example because an external disk was unplugged, Hippius
  deletes nothing and asks you first, with a banner and one notification.
  Restore files puts everything back, empty folders included; Remove deletes
  the files once you confirm how many; Decide later keeps them safe until you
  choose, and the notification's Review button brings the banner back.
- **Share a folder from Finder as a link, even one outside your Hippius
  drives.** Hippius uploads a copy of the folder for the link, leaving out
  hidden files and symbolic links, as a drive does. The copy counts toward
  your storage until the link expires or you revoke it, and is then removed.
  Later changes to the folder are not in the copy, so Shared Links marks the
  link "Uploaded copy". The share window opens right away and shows the
  folder's size once it has been measured. If a folder can't be shared (it is
  empty, too big, has a name a link can't hold, or holds one of your Hippius
  drives), the window says so before you confirm, and you can share it again
  once it is fixed. A link holds up
  to 50,000 files, each up to about 5 GB.
- **Every microphone shows up (Mac).** USB, Bluetooth, iPhone and virtual
  microphones are listed with the system default first, and cameras are
  listed before the camera has ever been turned on.
- **Show in folder from the sync queue.** Each file in the sync widget has a
  folder button that opens the Drive folder it is in, however deep.
- **Picking a window follows your windows.** While you choose a window, the
  highlight keeps up with windows that move, open or close.

### Changed

- **The link icon beside a shared file takes you straight to its link.**
  Shared Links scrolls to that file's row and highlights it, the way Show in
  folder points out a file in Drive, so it is easy to find among many links.

### Fixed

- **Folders sync on the Free plan.** A new folder no longer stays on "Syncing" forever when your account has no credits, and a folder that cannot start syncing now says why instead.
- **The storage card reads cleanly when you are over your plan.** The amount
  over no longer overlaps the storage figure; it sits on its own line when
  the card is narrow.
- **Uploads that keep failing no longer fill your disk.** Hippius now clears
  the temporary copy of a file whose upload has been failing for a day, even
  if it has retried many times since.
- **A file's sync error shows only on that file.** Two files with the same
  name in different folders no longer both show the error of one of them.
- **Opening a folder no longer deletes files in it.** Files whose names start
  with 'downloaded_', and empty files whose names start with 'file_', were
  removed when you opened their folder.
- **A file that can't sync now says why, and stays marked until it's fixed.**
  If two files' names differ only in capital letters, a file can't be read, or
  your disk is too full to download it, Hippius names the file and tells you
  what to do, instead of a vague "Sync failed. Please try again." Such a file
  offers Dismiss rather than a Retry that could not help.
- **A disconnected disk is called what it is.** When your Hippius folder is on
  a disk that isn't plugged in, Hippius says so once and changes nothing,
  instead of reporting a sync failure on every retry.
- **A folder link made from a copy no longer claims to share your whole
  drive.** Shared Links marks it "Uploaded copy" and no drive folder shows it
  as shared, since it holds a copy of the files rather than your drive.

## [0.6.6] - 2026-10-02

A smaller release that tidies up sharing and the menu bar. Folders shared with
you on their own are easier to tell apart from whole drives, invite limits are
explained in plain words, and the menu bar popover shows your balance in
dollars and who you are signed in as.

### Added

- **Invite a Manager by email.** The By email tab now offers Manager for a
  whole drive. The invite works once and expires after 24 hours, so the
  person needs to join within a day.

### Changed

- **The menu bar popover shows your balance in dollars and who you are signed
  in as.** It reads "Balance $0.36" like the rest of the app instead of a
  credit count, and an account signed in with Google, Apple or GitHub shows
  its email (or GitHub handle) with the account address underneath, in place
  of the block number.
- **A folder shared with you on its own is marked as one.** In Shared with me
  and when you open it, it carries a "Folder in a drive" badge so it no longer
  looks like a whole shared drive, and its row reads "Shared by" the owner
  instead of leading with the drive's name.

### Fixed

- **Clicking the Hippius icon in the menu bar opens the popover again**, on
  newer macOS versions and after the app reloaded in the background. A click
  used to show only the small Open Drive / Quit menu; that menu now opens
  with a right click.
- **A folder stops showing as shared once nobody has access.** After you
  remove the last person from a folder you shared by email, its "Shared" and
  "Manage access" marks go away. A folder with an invitation still waiting or
  a share link that still works keeps them.
- **A rate limited email invite says which limit you hit and the wait in
  hours and minutes**, such as "You've sent too many invites to this address
  today. Try again in 24h."

## [0.6.5] - 2026-09-29

Shared drives are here for everyone. On a Plus, Max or Scale plan you can share
a whole drive, or a single folder, with the people you work with, choose what
each of them can do, and change or take back their access at any time. People
you share with see it under Shared with me and keep it in sync on their own
computer.

### Added

- **Shared with Me is always on the Drive page, with Share a drive.** When
  nothing is shared with you yet, it explains what shared drives are for and
  links to the guide. Share a drive lets you pick one of your drives and opens
  its Share dialog.
- **Share one folder as a Viewer or Editor** (internal test builds only for now), by a single-use link or by email. People you share a folder with see it under Shared with me, can open it without seeing anything above it, and can do what their role allows. Whatever the server does not offer yet (single-folder sharing, Editor on a folder, email invites) says "coming soon" instead of disappearing.
- **Editors can share a folder by link from a drive someone else owns.** Viewers and frozen drives do not see the option.
- **Invite people to a shared drive by email.** The owner can send a single-use invitation from the Share dialog, see where each one is on the Links tab, and approve it once the person opens it.
- **Shared drives show people by name.** Members, invite links, Shared with me, the Added by column and File Details name each person, with their full address and email on hover.
- **Viewer and Editor now read as coloured badges**, the same ones the
  web console uses, so a list of drives can be read for access at a glance.
- **An Editor can upload into a shared drive they are only browsing.** That used
  to need a copy of the drive on this computer.

### Changed

- **Share by email or by link from one place.** The Share dialog now opens
  with two tabs at the top, By email and By link, instead of separate
  sections above and below the people list. It remembers the tab you used
  last, and Manage access's Invite and New link open the matching tab.
- **People you invite by email can join even after you close the app.** If
  they already have a Hippius account, they can join as soon as they open the
  invitation, without waiting for you or a Manager to be online.
- **Sending an email invite asks you to unlock first when the app is locked**,
  the same way creating a link does, and sends once you have. Cancel and
  nothing is sent; the address stays typed. If an invite could not be made
  ready for them straight away, the app says they may need approving when
  they open it.
- **Share a single folder in every release.** Folder sharing is no longer
  held to internal builds: share one folder as Viewer or Editor by link or
  by email, see folders shared with you, and change someone's folders from
  Manage access.
- **Shared drives are available in every release, not only beta.** Plus, Max
  and Scale plans can share a drive and invite people from the released app,
  and the plan cards no longer mark the shared team drive as coming soon.
- **Sharing drives and folders is part of the Plus, Max and Scale plans.** On
  Free and Starter, the Share dialog and Manage access show a short note with
  an "Upgrade plan" button in place of inviting people or creating links. You
  can still see who has access and remove people or links.
- **Shared drives have three roles again: Viewer, Editor and Manager.** A
  Manager can invite people by link or email, change roles, remove people,
  revoke links and let emailed invitations through, on a drive they do not
  own, from the same Share dialog, Manage access and drive header the owner
  uses. A Manager link works once and expires within 24 hours. A folder is
  still shared as Viewer or Editor, and the owner always keeps their access.
- **Sharing a drive or folder happens in one Share dialog**, with inviting
  someone by email and creating a link as two separate steps, so typing an
  address never turns a link into an invitation by mistake. Problems are
  explained right where they happen, and the dialog stays open so you can
  invite several people in a row.
- **The Share dialog shows who has access**: the owner, everyone in the
  drive or folder, and invitations still waiting. You can change someone's
  role or remove them right there, approve an emailed invitation that is
  waiting for you, and revoke a link you just made.
- **People you invite by email join without waiting for you.** Once they
  open the invitation, the app approves it on its own while you (or a Manager
  of the drive) are signed in, and tells you "{name} can join {drive}." Approve is still there if they
  are waiting while the app is closed or locked.
- **Manage access is one list** instead of tabs: the people who have the
  drive or folder, invitations still waiting, and every link with how often
  it was used and when it expires, all in one place.
- **Manage access stays easy to read on a big drive**: it shows the newest
  six people and three invitations, and up to ten links in full, each with
  its link ready to copy. A bar at the top jumps
  between people, invitations and links, and "Show all" opens a list you can
  search and filter. Long names and emails are cut short instead of running
  under someone's role.
- **Changing which folders someone can open now lets you add a folder**, as
  Viewer or Editor, not only take folders away.
- **Removing someone, cancelling an invitation, revoking a link or leaving
  asks right in that row**, with the red button and Cancel beside it, instead
  of opening a second window on top of the Share dialog or Manage access.
  Changing which folders someone can open now happens inside Manage access
  too. Escape or Cancel puts the row back.
- **The Share dialog's people line up on the right**: roles and Remove end at
  the same edge, Remove is red text, and the link's expiry picker fills the
  space before Create link.

### Fixed

- **An email invite sent from a locked app always goes out after you
  unlock.** Unlocking very quickly could leave the invite unsent.
- **The Share a drive picker has room to breathe.** It is now as wide as the
  Share dialog it opens, so drive names and the upgrade card no longer look
  cramped.
- **Picking the owner in "Added by" finds their files.** Inside a shared
  drive, files that show "Owner" in the Added by column because nobody was
  recorded as adding them now appear when you pick the owner, alongside the
  files the owner did add. The options show people by name, like the column.
- **A folder shared with you shows its own size.** In Shared with me, a
  folder shared on its own shows how big it is and how many files it holds,
  not the whole drive's figures.
- **Dropdown values are easy to read in light mode.** Roles and link
  expiry in the Share dialog and Manage access no longer show in a pale grey
  that looked disabled.
- **Invites and links show the right time left.** A 7-day invite sent a moment
  ago now says "7 days", not "6 days", and the Share dialog and Manage access
  always agree on how long an invite or link has.
- **Long names, emails and wallet addresses stay readable.** In the Share
  dialog, Manage access, the Added by column, Shared with me and your account
  menu, a long one is shortened in the middle to fit, so you still see how an
  address starts and ends and an email keeps its domain. Hover to see it in
  full, and "(you)" is always visible.
- **Sharing one folder no longer marks the whole drive as shared.** The drive
  list and drive header only say a drive is shared, and only offer Manage
  access for the drive, when the whole drive is. "Share drive" is still there
  to share it. A folder you shared on its own carries its own "Shared" mark and
  a Manage access button on its row, and the same in its header, where you see
  who has that folder and can make more links for it.
- **A frozen shared drive now says until when in plain words**, instead of a raw timestamp.
- **Accounts that sign in with an access key or a wallet no longer show a made-up
  `@hippius.local` email.** The account menu, sharing and Manage access show the
  name or the wallet address instead.

## [0.6.4] - 2026-09-23

### Added

- **Drive remembers how many rows you chose.** Pick 50 per page and it stays 50
  — in other folders, after visiting another page, and next time you open the
  app. The rows-per-page control also stops disappearing on folders that fit on
  one page, which used to leave you stuck on a size you could not change back.
- **Team chat: end-to-end encrypted channels and direct messages with your
  Hippius account, in the app.** Sign in with your Hippius account (no password
  to remember), and the same recovery key the web console uses unlocks your
  message history here too. Read and write in channels, direct messages and
  threads; react, reply, edit and delete; share images and files, and save
  what others send you straight to disk. Available on staging builds first.
- **Chat keeps you posted while you work elsewhere in the app.** A direct
  message or a mention in a channel shows a system notification (turn it off
  under Settings → Notifications → Chat), and the number of unread DMs and
  mentions appears on the app's dock/taskbar icon, in the window title and in
  the tray popover — even when you are not on the chat page.
- **Chat workspaces, like the web console.** A rail on the left lists the
  workspaces you belong to with their unread counts; create one, join the
  Hippius community, or paste an invite link to join a team. The channel list
  follows the workspace you pick, and the app reopens where you left off in
  each.
- **Share a drive with someone.** Drives on a Plus, Max or Scale plan can be
  shared: invite someone by link, choose what they can do, and manage who has
  access. Starter plans do not include shared drives, so the option is not shown.
- **Shared drives show who they belong to and what you can do in them.** A drive
  someone shared with you is marked in your drive list and says whether you are a
  Viewer or an Editor, instead of looking exactly like your own drives.
- **Choose what an invite grants.** Inviting someone to a drive now asks whether
  they join as a Viewer (open and download) or an Editor (also upload and delete),
  and says what the link allows before you send it.
- **The Drive toolbar stays put as you go deeper into folders.** New Folder,
  upload and the rest sat at the right edge until a long breadcrumb pushed them onto
  a second line, where they jumped to the left. They hold the right edge either way now.
- **Uploading and dropping files inside a shared drive works.** Opening a folder
  inside one lost track of the drive, so uploads quietly went to a folder on this
  computer instead. Drag and drop works there too.
- **The Drive breakdown cards no longer list categories nothing is in.** A drive
  uploaded only from the console showed "Desktop 0", "Mobile 0" and "Other 0"
  under the bar; those rows are gone.
- **The file-types card no longer says "(before tracking)".** That caveat is true
  of where a file was uploaded from, which older files do not record, but a file's
  type has always been known.
- **Drives shared with you show their size, file count and last change**, the
  same facts your own drives show. A drive whose figures have not arrived yet
  shows none rather than claiming to be empty.
- **Drives shared with you read like your own drives.** Each row shows a folder
  icon, its role as a badge, and a menu with Open, Sync to this computer and
  Leave drive.
- **You can leave a shared drive you never synced.** Leaving used to require a
  local copy of the drive first.
- **Open a drive somebody shared with you without copying it to this computer.**
  Clicking a drive under "Shared with me" opens it and browses its folders and
  files, the same way a drive you keep only in the cloud does. Syncing it locally
  is still there when you want a copy on this machine.
- **The drive list's pager is readable in dark mode.** Its page numbers were
  white tiles on a dark page.
- **Your drive list pages once it gets long, so "Shared with me" stays in view.**
  Drives other people shared with you sit below your own; with a lot of drives
  they were pushed off the bottom of the page.
- **Sharing a drive is offered on every plan, and says what it costs.** Picking it
  on a plan that does not include shared drives opens an upgrade prompt naming Plus,
  Max and Scale, rather than the option being hidden with no explanation.
- **A Viewer is no longer offered uploads they cannot make.** On a drive shared
  with you as a Viewer, the upload buttons are absent rather than failing later
  as a sync error. Editors are unaffected.
- **Changing a role says what it costs before you save it.** Demoting someone now
  warns that the invite link which admitted them is revoked too.
- **File Details says who uploaded a file in a shared drive.** Opening a file in
  a drive you share shows the person who put it there, or "You" when it was you.
  Files on your own private drives are unchanged — there is only one answer there.
- **A shared drive says so from the inside too.** Opening a shared drive shows
  the badge and, if it is yours, a Manage access button beside the breadcrumb —
  previously the only sign a drive was shared disappeared the moment you opened it.
- **Change someone's role without removing them.** Each member in the list has a
  menu offering Change role and Remove from drive; changing a role opens a dialog
  that says what the new role grants before you save it. Previously the only way
  to change what someone could do was to remove them and invite them again.
- **Manage access shows on a shared drive you manage**, whether or not you have
  synced it to this computer.
- **A Manager can manage the drive they were made a manager of.** Someone given
  the Manager role on a drive shared with them can now invite people, change
  roles and remove members from the desktop app, instead of only from the web
  console.

### Changed

- **Storage and plan banners on Overview use a button on the right**
  (Upgrade, See storage plans, Top up). Drive keeps an underlined text
  link under the banner copy so it does not duplicate the plan-chip
  Upgrade in the header.
- **Over-quota banners are red** (same danger treatment as no-plan), on
  Overview and Drive, for free and paid plans — uploads are paused.
- **Support tickets now ask what your question is about.** Pick Drive & sync,
  Shared drives, Credits & payments, Subscription, Account & sign in, Feedback
  or Other, instead of the old "Storage (Arion & S3)" catch-all, which also
  offered S3, something the app does not do.
- **Search starts at three characters.** In the sidebar search and when searching a
  folder that is not synced to this device, one or two letters now show "Type at
  least 3 characters" instead of a misleading "no results".
- **Sharing a folder as a link is no longer offered on a drive shared with you.**
  Only a drive's owner can mint a folder link, so the action used to be offered
  and then refused after you had chosen an expiry. Sharing a single file from
  such a drive still works.
- **A drive shared with you as a Viewer no longer offers you upload controls.**
  New Folder, Folder and File are hidden on a drive you can only read, and a file
  dropped onto it is refused with a line saying you have Viewer access and should
  ask whoever shared the drive to make you an Editor — instead of a failed upload.

### Fixed

- **Sync Queue when storage is full (HTTP 402).** Failed uploads say
  "Storage full. Upgrade your plan or free up space." instead of
  "Server error (402). Please try again." Credits-exhausted failures still
  show the credits wording. Files added to a sync folder while over quota
  fail with the same clear message.
- **Overview and Drive when you have no plan, or you are over Free / paid
  storage.** File, Folder, and Sync look disabled and do not open a picker
  or dialog on click. Drag and drop still explains with Subscribe (no plan,
  including the 30-day deletion notice) or Upgrade (full plan, files stay).
  Right-click upload items are disabled the same way. Backend write checks
  remain the last line of defence.
- **A drive that could never finish syncing now finishes.** Files the app
  could not unlock were downloaded again on every cycle forever, so the drive
  reported "syncing" without end and never caught up. They are now retried
  once, then set aside, and the sync moves on.
- **Deleting files is no longer stuck behind a long upload.** Removals now
  happen first, so a drive with a large backlog stops showing files you
  already deleted and stops paying to store them.
- **A file that can't be unlocked says so, and no longer offers a retry that
  does nothing.** It used to read "Sync failed. Please try again" and show a
  retry button — both wrong, because trying again never helps for these. It
  now tells you the file needs to be uploaded again or removed, and the retry
  button is gone for it (Skip and Exclude still work).
- **Downloading and sharing a file from a drive someone shared with you now
  works.** Both refused with "no local key material on this device" on a shared
  drive you are browsing rather than syncing — including for a Viewer, whose only
  way to use the drive is to open and download from it.

## [0.6.3] - 2026-09-17

### Added

- **The Overview shows what is in your Drive.** A card breaks your files down by
  type (images, videos, docs, others), and a tab switches it to show where they
  were uploaded from (desktop, console, mobile), the same picture the web
  console shows.
- **The plan card is out of the way inside folders.** It still sits at the top of
  Drive, but opening a folder gives the space back to the breadcrumb and the files.
- **Billing leads with your balance and your next charge**, side by side. The TAO
  deposit address card is gone from that row.
- **Billing now shows what you will be charged next.** A card beside your balance
  names the plan, the amount, when it renews and what pays for it, instead of that
  only appearing as a warning once your balance was too low to cover it.
- **Your plan's charge history is back on Billing.** Every charge, renewal and plan
  change for your Drive plan, with what it cost and whether it went through.

### Changed

- **Files are now shown a page at a time.** Drive and the folders inside it show
  15 rows with a pager underneath and a size control, instead of a list that grows
  as you scroll, and the loading placeholder is the size of the page you are about
  to get. Searching or filtering still looks across the whole drive, not just the
  page you are on.
- **The light / dark switch is now in the account menu.** Pick Light, Dark or
  System straight from the menu in the top right, instead of going to Settings.
  It is the same setting, so changing it either way keeps them in step.
- **Your balance is now shown in dollars.** What was "Total Credits" is now your
  account balance, quoted as "$5.13" rather than a token amount, everywhere it
  appears. One credit has always been one dollar; now you do not have to know that
  to read the number.
- **The Overview's plan card is gone, and its Manage button moved.** The storage
  card beside it was already showing the same plan name and allowance, so the two
  said one thing twice. Manage and Upgrade now sit in the storage card, next to the
  reading they act on.
- **The Plan card no longer says "about" the size of your plan.** A 500 GB plan is
  exactly 500 GB, and the "≈" made an exact number look like a guess.
- **A clearer line under "Welcome to Hippius".** The app is about your Drive, so the
  subtitle says so instead of mentioning compute.

### Fixed

- **Hovering the Drive breakdown now tells you what a bar is.** The file type and
  upload source charts on Overview showed coloured bars with no way to read one;
  hovering now names the category, its file count and its share, and the rest of
  the chart dims so you can see how far that category runs.
- **The file types chart explains its grey bucket**, the same way the upload
  sources chart already did.
- **"Sync needs your unlock password" no longer appears when nothing is wrong,
  and no longer sends you to the sign-in screen.** The notice could stay up on a
  device that was perfectly fine, and pressing it looked like being signed out.
  It now checks and disappears on its own, and only asks for your seed phrase
  when that really is the only way back.
- **The sync notice and the encryption password dialog are readable in dark
  mode.** Both were drawn in light colours whatever theme you were using.
- **Hippius repairs a local database left over from a much older version.** If you
  had installed Hippius long enough ago, one leftover table could stop the app
  setting up its local storage at all — so signing in failed every time, on every
  launch, and reinstalling did not help because the old file was still there. That
  file is now upgraded on the next launch, with nothing for you to do.
- **One part of local storage failing can no longer take out the rest.** A single
  problem used to discard every table, leaving an app that opened normally but
  could not save anything. Each part is now handled on its own, and if the pieces
  sign-in depends on are genuinely unavailable Hippius says so instead of failing
  silently at the end of every sign-in.
- **The app now tells you about a new version while it is running.** Updates were
  only ever found when you restarted Hippius or checked by hand, so a copy left
  open for days never offered one. It now checks in the background and offers the
  update once, without nagging.
- **Folders in a cloud drive now show a date.** They showed a dash where the files
  beside them showed the date they were uploaded; a folder now shows when it first
  appeared.
- **Sorting a folder now sorts the whole folder, not just the page you are on.**
  Sorting by name or size used to reorder only the rows on screen, so the order
  broke as soon as you turned the page.
- **Plan charges show their status again.** The Status column in your plan's
  charge history was blank for completed and paid charges.
- **Signing in with Google or GitHub no longer runs out of time while you are still
  signing in.** You had five minutes to finish in the browser, so creating your
  account or clearing a two-factor prompt could quietly use it up — and once it did,
  reopening the link from the browser could never work either. The window is now
  thirty minutes, and Hippius says when a sign-in has expired and that you need to
  start it again from the app.
- **A sign-in that fails now tells you why**, instead of always saying "Failed to
  complete authentication. Please try again." If Google or GitHub refused the
  request, you see their reason.

## [0.6.2] - 2026-09-11

### Added

- **Right-clicking anywhere on Overview or Drive now opens Hippius's own menu**
  instead of the browser's Back / Reload / Inspect menu, with Upload File, Upload
  Folder, New Folder, and Sync a Folder where each applies.
- **You can create an empty folder.** New Folder works inside a synced drive, inside
  a drive you are only browsing, and from Overview — where it asks which drive.
- **File Details now shows the file's Arion hash** (the BLAKE3 content digest)
  so you can copy it or open it on the file tracker.
- **Finder shows how each file in your Hippius folders is doing.** Files and
  folders carry a badge in Finder: synced, syncing, shared by link, or failed.
- **Hippius tells you when a folder lives inside Google Drive, Dropbox, OneDrive
  or iCloud Drive, or on Desktop, Documents, Downloads or Applications.** Those
  folders still sync. Finder badges and "Share with Hippius" cannot appear
  inside another provider's folder, and syncing waits for that provider to
  download each file. Finder may also skip badges on Desktop, Documents,
  Downloads and Applications. The folder row and the add-folder dialog now
  say so.

### Changed

- **Clearer names in the folder menu.** "Pause syncing", "Sync exclusions…",
  "Stop syncing on this device" and "Delete from Hippius" replace wording that did
  not say what each one affected. Stopping sync is no longer coloured like a
  deletion — it leaves your files alone — and deletion now sits last on its own.
- **A drive already synced to this computer no longer offers "Browse Contents".**
  That option picks which parts of a drive to sync, which is a question an
  already-synced drive has answered; Open shows its files. Drives not synced here
  keep it.
- **If your account has no storage plan, the Overview page now says so plainly.**
  A red notice above the Storage and Plan cards warns that files you have already
  uploaded are permanently deleted after 30 days without a plan, and that you
  cannot upload anything new until you subscribe, with a link to the plans. The
  Storage card itself no longer shows a full red bar, which looked like your
  storage was full rather than absent.
- **The Storage and Plan cards no longer stretch across very wide windows.** They
  keep a comfortable maximum width instead of spreading into empty banners. The
  rest of the page still uses the full width.
- **The upload buttons are tidier.** The icon sits closer to its label, and on the
  Drive page the icon now matches the size of the text beside it instead of
  looking oversized.
- **Subscription plan cards are less cluttered.** Each plan states its price once
  instead of repeating it underneath as a credits charge.
- **The plan card in the page header is much smaller.** It used to grow to four
  stacked lines when an account was low on credits — the moment it was most in the
  way. The usage bar and its numbers now share a line, the low-credits warning sits
  beside the plan name, and the button reads "Top up".
- **The Upgrade and Top up buttons now look like the actions they are.** They are
  filled brand buttons rather than plain pills, so they stand out from the
  navigation buttons around them.
- **The upload buttons are shorter and clearer.** They now show an upload arrow with
  "File" or "Folder" instead of "+ Upload File" — the plus suggested creating
  something new, when these upload something you already have.
- **Security and API Token warnings now match the rest of Settings.** They
  sit in the same card style as the rows around them, instead of a yellow box.
- **Billing's credits and deposit cards have more room inside**, so the
  balance, address, and buttons are no longer packed together.
- **Finder badges on your files are easier to see.** They fill the badge well
  instead of sitting small inside it.
- **Every upgrade and top-up prompt now goes to the same place**, the Billing page
  in Settings. The separate Subscription Plans page is gone — it showed a subset of
  what Billing shows, so the two prompts used to lead to two different screens.
- **Billing and plans are one place instead of two.** "Subscription Plans" and
  "Billing" were separate sidebar entries for the same subject. Your Drive plans
  now live inside Billing, and Billing has moved into Settings.
- **The folder path now starts at "Drive"** wherever the folder is synced, instead
  of "Local" or "Remote". Clicking it returns you to the full folder list.
- **Getting back out of a folder is obvious now.** There is a back button next to
  the folder path, and the path itself is easier to read. Before, the faint trail
  of folder names was the only way out.
- **You can upload straight from the folder list**, without opening a folder first.
- **You can sign in with Apple.** The button was there but permanently greyed out;
  it works now.
- **Uploads into a folder you are browsing show in the sync queue**, alongside
  everything else being synced, instead of a message that sat on screen for the
  whole upload.
- **The share button is back on files you are only browsing.** Opening a file from
  a drive that is not synced on this computer showed no share option; it does now,
  and the link works the same way.
- **Folders expand inside drives that are not synced on this computer.** The arrow
  next to a folder did nothing there; it now opens the folder in place, the same as
  it does for folders synced here.
- **Search works inside folders that are not synced on this computer.** It now
  searches the whole drive, including subfolders you have not opened, the way it
  already did for folders synced here.
- **You can create folders in drives that are not synced on this computer.**
- **You can now upload into folders that are not synced on this computer.** Open a
  folder you are only browsing and add files to it directly; they go straight to
  your Drive without downloading the folder first.
- **You can rename files in folders that are not synced on this computer**, from the
  same menu as anywhere else, without downloading the folder first.
- **Clicking a folder in Settings opens that folder**, instead of dropping you on
  the Drive page to find it again.
- **All your folders are in one list.** The Drive page split them across three
  headings — folders on this computer, folders from other devices, and folders
  synced nowhere. They are now a single list, each row showing where that folder
  actually is: a cloud mark for the ones not on this machine, and a line naming
  the device that has it.
- **Drive always opens on your full folder list.** It used to reopen wherever you
  last were, which left no reliable way back to the top — clicking Drive in the
  sidebar returned you to a folder rather than the list. This replaces the
  "reopens where you left off" behaviour added in 0.6.0.
- **The button in the top corner now offers what your account actually needs.**
  On the free plan it offers to upgrade instead of topping up credits, which buy
  no Drive storage. On a plan it shows how much of your storage you have used, and
  offers an upgrade once you pass 80% — or a top-up only when your credits will not
  cover the next renewal. A healthy plan is not sold anything. The same cell now
  behaves this way on the Drive page as well as the overview.
- **Billing no longer mixes in plans for a different product.** The credit-reload
  packages and the billing history table have been taken off the page, so it shows
  the plan that governs your Drive storage and the credits that pay for it.
- **"Confidential Computing" is gone from the sidebar.** The entry held only
  Virtual Machines, which is not available yet, so it advertised a section that
  led nowhere.
- **The upload buttons say what they do.** "+ New Folder" and "+ Add Files" are now
  "Upload Folder" and "Upload File", worded the same way everywhere they appear.
  The old wording suggested you could create a folder in the app, which was never
  possible — both buttons send something that already exists on your computer.
- **Setting up a folder to sync reads differently from uploading one**, so the two
  are no longer easy to confuse.
- **Drive now shows your plan and how full it is.** The Drive page header carries
  the same plan card as the home page — which plan you are on, a bar showing how
  much of it you have used with the figures and percentage below it, and an
  Upgrade or Top up Credits button when you need one — in place of the old
  Subscription Plans button. It stays with you inside every folder.
- **The plan in the page header says how much storage is left.** On the free plan
  it showed only the size of the allowance; the header now states what you have
  used out of it, and what percentage that is. A subscribed account is headed by
  its plan's name rather than a generic "Active Plan".
- **You are told before a plan fails to renew.** When your credits will not cover
  the next cycle, the page header and the billing page say so and count down to the
  renewal date, and a single notification is raised in the ten days before it —
  once per billing cycle, not once a day.
- **A drive with no folders yet explains what to do.** The folder list showed an
  empty panel; it now says the list is empty and offers to sync your first folder,
  on both the Drive page and in Settings.
- **The home page no longer repeats your plan in the header.** The Storage and Plan
  cards below it already say all of that, with the room to say it properly.
- **The plan card no longer quotes your monthly price back at you.** It shows the
  plan and its storage; billing detail is behind Manage.
- **A plan with room left ends cleanly.** The page header no longer leaves an empty
  gap where an Upgrade button would have been.
- **You can upload straight into a drive that is not synced on this computer.** The
  folder picker in the upload dialogs now lists those drives too, for files and for
  whole folders, marked so you can tell them apart. Inside such a folder there is now
  an Upload Folder button beside Upload File and New Folder.
- **The Drive page tells you when your plan needs attention** — a renewal that
  failed, a cancelled plan, or one still being set up — reading the same source the
  web console reads, so both say the same thing.
- **A brand-new account is shown the storage plans on the Drive page**, under the
  empty state, instead of an empty page with nothing to do next.

### Fixed

- **Right-clicking outside your files no longer offers New Folder.** The menu
  appeared on every page — Settings, Security, Notifications — where there are no
  folders to create one in. It is now limited to Overview, your drives and the
  folders inside them, and right-clicking a text field offers Cut, Copy and Paste
  again.
- **Storage bars are visible in light mode again.** The groove behind the bar was
  almost the same colour as the card, so a drive with little used looked like it
  had no bar at all.
- **The folder menu's actions work again.** Pause syncing, Sync exclusions and the
  rest all opened the folder instead of doing what they said, because choosing an
  item also registered as a click on the row behind it.
- **Folders that are not synced on this computer can be opened again.** Drives
  shared with you, and your own drives from other devices, did nothing when
  clicked on some screens — so their files could not be browsed at all.
- **The Billing page's help tooltip is now a short guide.** It repeated the
  subtitle word for word; it explains the two ways to pay for a plan instead —
  by card through Stripe, or from your credit balance — and links to the billing
  documentation.
- **The low-credits warning now explains itself, on the page where you can fix
  it.** Billing shows a red card naming your plan, what it costs a month, your
  balance, and when the renewal falls due — replacing a one-line amber note that
  only said credits were low, and which had stopped appearing on Billing at all.
- **Plan prices are quoted in dollars everywhere.** The dialog that confirms a
  subscription used to describe the same price in credits that the plan card had
  just shown in dollars. Credits are still named where they are the subject — the
  balance, topping up, and the credits payment option, which states that one
  credit is one dollar.
- **The API token screen is no longer part of Settings.** The token is for
  calling the Hippius API from scripts and the console, not from the desktop app.
- **The Free plan card no longer claims to be your current plan when it isn't.**
  Subscribers saw it labelled "Current Plan" beside their actual plan's Cancel
  button; it now reads "Default Plan", the one you return to if you cancel.
- **Accounts signed in with an access key no longer see the Free plan at all.**
  They are not entitled to it, so offering it was misleading — and cancelling a
  paid plan now says plainly that it leaves them without storage.
- **The rename dialog closes as soon as you confirm.** It used to stay on screen
  until the rename finished, which on a cloud folder could take several seconds;
  progress now shows in the notification instead.
- **Renaming a folder in a cloud drive now works, and takes its contents with it.**
  Renaming a folder you are browsing but not syncing either failed outright or
  moved the folder while leaving every file inside it under the old name.
- **Renaming a folder works again.** Renaming a folder inside another folder failed
  with an error, because the app looked for it at the top of the drive instead of
  where it actually was.
- **The billing cards are sized for what they hold.** The deposit address was being
  shortened on a window with room to spare, and on a large screen both cards
  stretched into empty space. They now stop at their natural width, with the address
  shown in full.
- **The Drive plan notice is easier to read.** The cancelled-plan and failed-renewal
  warnings now match the web console's style instead of filling a block of colour.
- **The account menu says who you are signed in as.** It showed only your wallet
  address; it now leads with the email or handle you signed in with, with your
  address below it, and the open menu names your account, your email and which
  service you signed in with — matching the web console. Your email and provider now
  survive a restart, so the menu no longer forgets who you are after relaunching.
- **The Excluded filter only appears when you have excluded something.** It used to
  show on every drive, where pressing it could only ever return nothing.
- **Upload Folder and Sync a Folder are easier to tell apart.** They are separated on
  the toolbar and each says what it does, so a one-time copy is not mistaken for
  setting up a folder that stays in sync.
- **Renaming a file inside a folder that is not synced on this computer works.**
  The option was there but greyed out; only folders could be renamed. The new name
  now appears straight away instead of after leaving the folder and coming back.
- **Large files upload to a cloud folder again.** Uploading a big file into a folder
  that is not synced on this computer failed with a server error at the very end of
  the transfer. Files of any size now go up the same way they do for a synced
  folder, still encrypted on your machine before they leave it.
- **You can see that a cloud upload started, and it stays in the list.** Uploading
  into a folder that is not synced on this computer now shows a brief confirmation
  that the upload has begun, and the files stay in the sync list until your next
  upload instead of disappearing a few seconds after they finish.
- **A folder added from Settings gets Finder badges right away**, not after
  the next launch, and a removed folder stops showing them.
- **The "Turn on the Hippius Finder extension" notice no longer comes back after
  you enable it and relaunch.** The app now waits for macOS to confirm the
  switch before recording that it is on.
- **"Share with Hippius" in Finder switches itself on.** On a Mac it is turned on
  for you on the first launch and comes back by itself after a macOS or Hippius
  update, instead of asking you to turn it on. If it is ever off, Hippius asks once
  per launch, with a "Don't ask again" option, and Settings › Sync & Storage has a
  switch for it.
- **Uploads and share links work again on every paid plan.** Some accounts saw
  "This would go past the storage your plan includes" with plenty of room left;
  Hippius now checks with the server before refusing, instead of working it out
  on its own.

## [0.6.1] - 2026-09-07

### Added

- **Choose a storage plan without leaving Hippius.** A new Subscription Plans page
  under Account lists every plan with what it includes, shows the one you are on,
  and lets you subscribe, upgrade, downgrade or cancel. Pay from your credits, or
  by card through Stripe in your browser.
- **Support can diagnose problems faster from the logs you send.** Logs attached to
  a support ticket now say which app version and platform they came from, and if
  the app ever crashes, what went wrong is recorded instead of being lost.
- **Preview far more of your files without leaving Hippius.** Word documents open as
  real pages, PowerPoint decks as slides you can click through, spreadsheets and CSVs
  in a familiar spreadsheet grid with a formula bar and sheet tabs, and Markdown,
  text, JSON, HTML and SVG files all open in the same viewer as your photos and
  videos — with the same arrow-key navigation, thumbnails, download and delete.
  Files are previewed on your own machine; nothing is sent to an outside viewing
  service. Anything too big to open quickly still offers a download instead, and
  says so.
- **You can see what you are about to share from your file manager.** Right-clicking
  a file and choosing "Share with Hippius" now shows its size, and says so when the
  file changed moments ago, so a download still in progress is obvious before you
  create the link.

### Changed

- **Your storage is now measured against your plan.** The home page shows how much
  of your plan's storage you have used, and names the plan you are on — including
  the free plan, which every account has. It previously showed how much storage
  your credit balance could buy, which is not the same thing as the space you have.
- **Plan cards no longer suggest shared drives are ready to use.** The shared team
  drive line is greyed out on the plans that include it, until the feature is
  switched on.
- **Choosing how to pay is simpler.** The two ways to pay sit side by side, with
  card first and picked for you, since paying from credits needs a balance you may
  not have yet. The card option shows the cards and wallets the checkout accepts,
  and one line underneath explains whichever you have picked. If your balance will
  not cover the plan you can still open the credits option, so you can see how far
  short you are and top up from there.
- **Shared drives are hidden until they launch.** Sharing a drive with someone and
  the "Shared with me" list are not available in this release, matching what the
  plan cards say. Drives already set up keep syncing as normal.
- **The "Drive Credit Usage" card is gone from Billing.** Drive storage is sold as a
  plan now, so what your credits were spent on there no longer describes the space
  you have.

### Fixed

- **Uploads now stop when your plan is full, instead of failing later.** An upload
  that would go past your plan's storage is refused up front with a link to the
  plans page — the same answer the web console gives. Accounts on the free plan
  were previously allowed to keep uploading here after passing their limit.
- **A full plan now always points you at the plans page.** Adding a folder from
  Settings, uploading into an existing folder, or creating a share link while your
  Drive is full used to end in a plain error message with nowhere to go; all three
  now open the same "Not enough storage" prompt as the other upload paths.
- **Excluding a file from the "Sync Issues" dialog now sticks**, including names with
  brackets or braces such as `Movie [2019].mkv`. Before, the file kept failing, the dialog
  kept coming back after every restart, and in some cases a differently named file was
  excluded instead. Retry now clears such a stale exclusion too. Files you untick in the
  folder browser are covered by the same fix.
- **Dismissing the "Sync Issues" dialog now sticks.** It no longer comes back every couple
  of minutes, or after every restart, for files you have already seen. It reopens only
  when a new file starts failing, and then lists everything that needs attention.
- **Photo thumbnails show real previews again.** Small preview images in the
  file grid and the viewer's filmstrip could appear as broken-image icons even
  though the photos themselves were fine.
- **Huge photo folders no longer freeze the app.** Browsing or previewing a
  folder with thousands of pictures could lock everything up with spinners
  that never finished; thumbnails now load only as they come into view, and
  much faster.
- **Photos now show up when you open them.** Clicking the eye icon on an image
  could leave a loading spinner turning forever, even though the picture had
  already finished loading behind it.
- **Linux updates no longer fail with a permission error.** On a `.deb` install, Hippius now opens the GitHub Releases page so you can download the new package, instead of trying (and failing) to install it from inside the app.
- **macOS no longer asks "Hippius would like to access data from other apps"
  every time you open the app.** Answering Allow never made it stop; the prompt
  is now gone entirely, and Finder right-click sharing works exactly as before.
- **Uploading a file that already exists no longer replaces it silently.** The previous file stays; a confirmed replace is a follow-up.
- **A finished delete is titled as a delete**, not "Sync Complete".
- **Syncing a folder from another device uses the folder you picked.** Choosing the existing folder no longer creates a nested copy with the same name.
- **The subscribe offer still shows if plan prices fail to load**, instead of looking like you are already on the top plan.
- **Plan sizes on Billing now match the marketed amounts.** The 3 / 150 / 450
  credit plans show 1 TB / 50 TB / 150 TB instead of 999 GB / 49 TB / 149 TB.
- **Downloaded folders keep the original file dates.** Zip entries no longer
  all show 1 January 1980.
- **A folder you remove from this computer is not labelled with this
  computer's name.** It stays under "Not synced on this computer" without
  repeating the device line.
- **Home storage used, total, and free now add up.** Remaining space uses
  the same unit and decimals as the total, so a card no longer reads
  “31.91 GB of 5.03 TB used” next to “5 TB free”.
- **Hidden files no longer reappear in Drive as waiting to sync.**
- **A folder's size and file count now leave out the files you excluded.**
  Excluded files still show in the folder (they are not uploaded); the row
  numbers match File No, which also skips them.
- **The low-credits warning clears after you add credits.** The bell no longer
  showed an unread "you're running low on credits" notice next to the one saying
  your credits had just landed.
- **Closing the window on Linux and Windows now quits Hippius.** The app
  no longer leaves a background process running after you click the window X.
- **`--version` prints the version and exits.** Running Hippius with `--version`
  or `-V` no longer opens the full app.
- **Folder sizes stay correct as you work.** A folder's size and file count now
  update right away when you delete or add something inside it, or when a file
  arrives from another device — previously they could keep showing the old
  numbers until the app was restarted.
- **Adding a large folder no longer freezes the app.** Dropping a multi-gigabyte
  folder in used to lock the window until the copy and encryption finished.
- **Sync complete notifications name the file.** A single finished file shows
  its name in the bell; several files show how many.
- **Replacing an already-synced file can no longer upload a half-copied version.**
  Adding a file over one you already had could, if the copy was slow, be picked up
  while it was still being written and back up an incomplete copy.
- **Adding a folder no longer counts hidden files in the file total.**
- **A folder's file count updates as soon as you add to it.** Adding a file or
  folder could leave the count in Drive showing the total from before the upload
  until something else changed that folder.
- **A failed update now tells you what to do next.** Instead of "Please try
  again later", Hippius names the problem and links to the download page for
  your release channel, with the right instructions for how your copy was
  installed.
- **Files you exclude with a pattern like `*.bin` stay in Drive as excluded.**
  They are not uploaded, they do not count toward File No or storage totals,
  and Recent Files no longer shows them. Clearing the pattern brings them
  back to a normal row without a manual refresh. Folders you exclude
  (`node_modules/`) still stay off Drive.
- **An exclusion pattern that can't work is refused when you type it.**
  Previously a malformed pattern was saved and listed as active while
  quietly excluding nothing.
- **Files that vanish before upload no longer mark the whole sync as Failed.** A
  temporary file that the app or the system deletes mid-sync used to leave the sync
  widget, the tray icon and the tray panel showing a red "Failed" at 100%, even
  though every file you actually cared about had synced. Genuine failures still
  show as before.
- **Storage on the home page no longer sticks at 0 B right after a sync.**
- **File search understands patterns like `*.pdf`.**
- **A folder you remove from this computer is listed as not synced here, not as
  if it came from another device.**
- **A share link is never created for a file that is still being written.** If the
  file changes while the link is being prepared, the link is withdrawn before you
  ever see it, instead of handing out a link to a half-copied file.
- **"Reveal in Finder" now opens your file manager on Linux.** On some desktops it
  reported success and opened nothing.
- **Deleting a folder from your account now also clears it from this computer when
  that folder's sync was paused.** Previously the local copy was left behind.

### Security

- **Unlocking and setting the unlock password can no longer overwrite your files' keys.**
  Now that an unlock password can also be set from Hippius Console, unlocking with a
  password that protects a different seed than the one this device's files were
  encrypted with is refused with nothing changed, and "Set Unlock Password" refuses to
  replace an unlock password that was already set elsewhere.

## [0.6.0] - 2026-08-28

### Added

- **Browse folders synced from your other devices without downloading them.**
  Click a folder under "Sync from Other Devices" to open it like any drive —
  navigate subfolders, see real sizes, preview and download individual files,
  and share files or folders via link, all straight from the server. Files
  load a page at a time as you scroll, so even huge camera rolls open
  instantly, and the app reopens wherever you left off.
- **Release pages now name the file to download** for each platform, and publish a
  checksum for every file so you can confirm a download arrived intact.

### Fixed

- **Filters and search now work while browsing inside a folder.** Applying a file-type,
  date, size, or search filter inside a synced folder — including folders synced from
  your other devices — quietly kept showing the full unfiltered list with the filter
  chip still on.
- **The Mac download list no longer offers a file that installs an incomplete copy.**
  Release pages carried a second Mac file next to the disk image that read as an
  alternative download but was missing "Share with Hippius" and Apple's security
  check. It is gone from current releases and will not appear on new ones.

## [0.5.1] - 2026-08-28

### Fixed

- **Updating on a Mac no longer removes "Share with Hippius".** Installing from the
  disk image gave you the right-click share menu, but every automatic update after
  that quietly replaced Hippius with a copy that did not include it — so the feature
  disappeared and could not be switched back on from Settings, because it was no
  longer there to switch on. Updates now install the same complete, Apple-checked
  copy the disk image contains. If yours went missing, reinstall from the disk image
  once; updates from then on keep it.

## [0.5.0] - 2026-08-27

### Added

- **Try new features early with the beta channel.** Choose **Explore Beta** from
  the account menu to move onto builds that get new features first, before they
  are fully stabilized. Hippius downloads the build and restarts. You can go back
  to the stable version at any time from Settings.
- **Live Photos and HEIC images now preview throughout Drive**, including HEIC
  thumbnails, reliable repeated Live motion playback on supported systems, and
  an immediately disabled LIVE badge with an explanatory tooltip on Linux.
- Drive, Billing, and Support information tooltips now link directly to their relevant
  documentation.
- **Forgot your unlock password?** You can now set a new one using your seed phrase,
  instead of being locked out of your own files.

### Changed

- **Uploads are substantially faster**, especially on slower or long-distance
  connections — parts of a file now transfer at the same time instead of one after
  another.
- **Much faster startup for large libraries.** On a test account with 275 GB and 73,000
  files, the "preparing" step after relaunching or waking the computer drops from around
  30 minutes to seconds. Requires the matching server update to be live.
- **Lighter on your machine when idle** — less background activity when nothing needs
  syncing.
- Uploads made from the desktop app are now labelled as such in your account's usage
  breakdown, instead of being counted as "other".
- The information tooltip on the Files page now explains what the page actually holds:
  the folders you sync from this computer, and why your unlock password is needed to
  open them.
- **A shared folder link now shows what is in the folder right now.** Previously the
  link handed over a zip of the folder as it stood the moment you shared it, so
  anything you added later was missing and creating the link meant waiting for the
  whole folder to be packed. Links are now created instantly and stay up to date.

### Fixed

- **"Share with Hippius" now registers itself on Mac.** On some Macs the right-click
  menu never appeared no matter what you did in Settings, because macOS had never
  registered the feature at all — so it was not in any list to switch on. Hippius now
  registers it at startup, and the notice explains what to do when it is missing
  entirely rather than assuming it is only switched off.
- **"Share with Hippius" now turns itself on.** On Mac, the right-click share menu was
  missing on new installs, and the notice about it sent you to a Settings list that
  often did not contain Hippius at all. The notice now has an **Enable** button that
  switches the feature on for you, and only falls back to opening Settings if that does
  not work. Opening Hippius straight from the downloaded disk image no longer shows that
  notice at all — nothing there can turn the feature on, so it now just asks you to move
  Hippius to your Applications folder first.
- **Every build now reports its real version number.** Installed copies all claimed to
  be version `0.0.1`, so there was no way to tell which build you were running when
  reporting a problem.
- **Reclaimed disk space lost to interrupted uploads.** While preparing an upload,
  Hippius writes a temporary encrypted copy of the file. Copies left behind by uploads
  that were interrupted — by a dropped connection, a pause, or quitting the app — could
  pile up until the drive ran out of space. Hippius now clears out the leftovers every
  time it starts, and when you remove a synced folder. Existing users get the space back
  automatically on the next launch; there is nothing to run or delete by hand.
- **Sharing a second file** showed the first file's link instead of starting fresh.
- **Progress indicators no longer give up** part-way through preparing a large folder.
  They used to reset while the app was still working.
- **"Sync Now" no longer looks frozen** after reviewing changes, and now tells you
  clearly when a sync is already running instead of leaving the button spinning.
- **The Review Changes screen reflects your choices.** Selections highlight correctly,
  and your decisions are no longer wiped while you are still making them.
- **Deleted folders disappear immediately** instead of lingering until you navigate away
  and back.
- **Fewer failed sign-ins** with Google, GitHub and Apple. Clicking sign-in twice, a slow
  server, or the app restarting mid-sign-in no longer leaves you stuck.
- **Sessions survive everyday interruptions.** A temporarily locked system keychain no
  longer signs you out, and signing out of one account no longer disturbs another.
- **You now get a clear message when your session expires**, instead of syncing quietly
  failing in the background.
- **Windows builds work again.** A packaging fault had been blocking Windows releases
  entirely; Windows is now covered by automated testing so it cannot recur unnoticed.

### Security

- **Password-protected share links can no longer be copied as unprotected links.** The
  Shares page could hand out a password-free link for a file you had explicitly
  protected.
- **Your access token is no longer stored in browser storage.** Sign-in now relies on the
  app's own protected storage, so a copy of your profile folder no longer exposes a
  usable credential.
- **Sign-in links are no longer written to log files**, so a support log can never carry
  a working credential.

## [0.2.3] - 2026-08-20

Already in users' hands before this file was first published. These notes were written
alongside the work but never appeared in a release, and they are recorded here so the
`0.5.0` notes do not announce them a second time. `0.2.2` and `0.2.3` shipped other work
as well — the Finder and Linux "Share with Hippius" menu, empty folders, the home
storage and plan cards, and the offline banner — which was never written up and is not
reconstructed here.

### Added

- **Share links can now expire.** Choose 24 hours, 7 days, 30 days, or until you revoke
  it — both in the app and when right-clicking a file in Finder on Mac.
- **Password-protect a share link with your own password**, from either place.
- **Your computer stays awake while files are transferring.** Long uploads no longer die
  when the machine goes idle. The screen can still switch off, and closing the lid still
  puts the machine to sleep as normal.
---

## Earlier releases

Version `0.2.1` and everything before it predates this file. `0.2.1` itself was an
internal release-validation build, never distributed to users, and the versions before
it were released without written notes — so rather than reconstruct them after the fact
and risk saying something inaccurate, they are left out here.

For the raw history of those builds, see
[Releases](https://github.com/thenervelab/hippius-desktop-internal/releases).
