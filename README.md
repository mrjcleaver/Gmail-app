# Groups BCC Mailer

A Gmail add-on that adds the **individual members** of one or more Google Groups to a message's **BCC**. Nested groups are expanded, duplicates removed, and your organization's exclusions applied. You review the list first, and nothing is sent until you press **Send** yourself.

Requirements: see [Requirements.md](Requirements.md).

## What you need

- A Google Workspace account that can read the group directory. Either:
  - a super admin, or (better)
  - a custom admin role with only the **Groups → Read** privilege (Admin console → Account → Admin roles → Create new role).
- Node.js 20+ on the machine you deploy from.

## Install (about 10 minutes)

1. Turn on the Apps Script API for your account: <https://script.google.com/home/usersettings>.
2. In this folder:

   ```bash
   npm install
   npx clasp login --no-localhost        # open the link; when the browser lands on a
                                         # failing localhost page, paste that whole URL back
   npx clasp create-script --type standalone --title "Groups BCC Mailer" --rootDir dist
   npm run push                          # builds, tests types, uploads dist/ to Apps Script
   ```

3. `npx clasp open-script` (or open the project at <https://script.google.com>), then choose **Deploy → Test deployments → Install** (application: *Google Workspace Add-on*).
4. Reload Gmail. The first time you use the add-on, Google asks you to authorize it.

## Use it

**In a message you're writing (recommended):** open a new message or a draft, click the add-on icon in the compose toolbar, and choose **BCC group members**.

1. Search for groups and press **Add** for each one.
2. Press **Review recipients** to check the counts, warnings and where each person came from. Remove anyone you don't want (you can **Restore** them).
3. Press **Add N to BCC**. Recipients already in To, Cc or BCC are not added again.
4. Write the message, then send it yourself.

**From the Gmail side panel:** open the add-on from the right-hand panel and follow the same steps. The last button creates a new draft with BCC filled in; open it from **Drafts**.

## Organization policy (optional)

In the Apps Script editor, go to **Project Settings → Script properties** and add a property named `POLICY` containing JSON. Every field is optional:

```json
{
  "authorizedUsers": ["@yourdomain.org", "someone@partner.org"],
  "restrictedGroups": ["youth-members@yourdomain.org"],
  "suppressionList": ["do-not-contact@yourdomain.org", "@minors.yourdomain.org"],
  "internalDomains": ["yourdomain.org"],
  "allowExternal": true,
  "excludeSender": true,
  "excludeDeliveryOff": true,
  "maxRecipientsPerMessage": 2000,
  "maxExternalPerMessage": 500,
  "maxNestingDepth": 10,
  "maxMembershipRecords": 50000
}
```

| Setting | Effect |
|---|---|
| `authorizedUsers` | Who may use the add-on (addresses or `@domain`). Empty means everyone who installed it. |
| `restrictedGroups` | Groups that are hidden from search and never expanded, even when nested inside another group. |
| `suppressionList` | Mandatory exclusions. Users cannot restore these people. |
| `excludeDeliveryOff` | Excludes members who turned off email from **every** group they were found in. |
| `max*` | Limits. An audience over a limit is blocked with an explanation and is never cut short. |

Invalid settings fall back to their defaults and are shown as warnings in the add-on.

## Behaviour and safeguards

- Membership is resolved again when you confirm. If it changed, you're shown the new list and asked to confirm again.
- Groups the add-on can't read (permission denied, missing, "all users in the organization", too deeply nested) are listed as **incomplete**. You have to tick an acknowledgment before applying an incomplete audience. Group addresses are never put in BCC in place of their members.
- Suspended or archived accounts and unusable addresses are excluded and reported.
- Logs (Apps Script → Executions / Cloud Logging) record who did what, which groups and how many people. They never record recipient addresses or message content.
- Working state is kept in a per-user cache for 20 minutes. No membership lists are stored.

## Development

```bash
npm run build   # type-check + bundle src/ → dist/Code.js
npm test        # unit tests, §16 acceptance scenarios, and a simulated run of the built add-on
```

`src/core` is plain TypeScript with no Google dependencies. `src/gas` wraps Apps Script services, `src/ui` builds the cards, and `src/main.ts` holds the entry points (each export becomes a global Apps Script function).

## Known limitations

- Each click must finish within Apps Script's 30-second limit. Very large or deeply nested selections (many thousands of members across many groups) may time out; if so, select fewer groups at a time.
- Reading the directory requires an admin role (see above). Ordinary users without one see an explanation instead.
- If the add-on is open in two compose windows at once, they share one working selection.
- Not yet built (later releases): saved audiences, intersection/difference of groups, splitting large audiences across several messages, communication categories, and export.
