# Lapag: plan

Name: **Lapag** (Filipino: "to lay down"). AWS names start with `lapag-dev` and `lapag-prod`. S3 bucket names get a random ending.

Status: rules settled. Connection test built (`apps/connection-test`), waiting for results from real phones. The game itself is not built yet.

## Goal
A browser card game for a group of friends when the cards get left behind. No app store. Tracks bets and utang (who owes whom). Real money stays in cash; the app only keeps the record.

## Games and tutorials
- The app will hold many games. Bet Game is the only one for now.
- There is a Tutorials section, with one tutorial per game. Every new game ships with its own.
- Bet Game tutorial: 10 steps, a practice round and a short quiz.

## Bet Game rules
- 2 to 9 players plus one blind hand. One 52-card deck, 5 cards each, no swapping.
- Everyone adds the agreed base bet to the pot at the start.
- From the first caller, clockwise, each player gets one turn: pass or bet. No matching or raising.
- Minimum bet is 1 peso. Maximum ("all in") is the pot amount.
- Passing means out for that round, even with the best hand.
- Bets go into the pot. All cards are then shown.
- One winner: the best hand among those who bet and the blind. A lone bettor still has to beat the blind.
- If a player wins, they get back twice their own bet and the rest stays in the pot.
- If the blind wins, everything stays in the pot.
- First caller moves clockwise each round.
- If the pot is below the starting amount (players x base bet), everyone adds the base bet again. Players can also all agree to add.
- When play stops, the leftover pot is split equally.
- Someone can join in the middle of a game. They are dealt in from the next round.

Example: 6 players add 5 each, pot 30. Ana bets 10, Ben 5, Carl 10, others pass, pot 55. Carl wins and gets 20. The pot is 35, so nobody adds.

### Assumed, not yet confirmed by the owner
- A player who joins mid-game adds the base bet to the pot, and the pot's minimum goes up to match the new player count.
- A player who leaves mid-game takes their cash. What they already put in the pot stays.
- If the leftover pot doesn't divide evenly, the extra goes to the next first caller.
- If the host's phone drops out, another phone can take over. The current round restarts and its bets are returned.
- Tonight's utang is included in who pays whom at the end. Anything unpaid goes to the utang list.

### Hand ranking and ties
- Normal poker rankings.
- Ties are broken by card value.
- Only if every card value is the same: suits, highest to lowest: diamonds, hearts, spades, clubs.

### Options when creating a game
- Base bet per person.
- All-in limit:
  - Fixed (default): the pot at the start of betting, same for everyone.
  - Growing: includes bets already made in that round.

## Utang tracker
- Borrow at any time, including mid-round. Pick the lender and amount; the lender approves.
- Visible to everyone. Partial payments allowed; the lender confirms payment.
- Debts between the same two people are netted.
- Unpaid utang carries over to the next session.
- Can be used alone when playing with real cards.

## Connection
- With internet: open the link and enter a room code. AWS runs the table.
- Without data: same Wi-Fi or hotspot, and one phone hosts. Anyone can host from the same app. Each player scans the host's QR code, then the host scans theirs (WebRTC data channels, no STUN).
- The app is an installable PWA that opens without internet. Everyone installs it and opens it once with internet first.
- The host keeps the app open with the screen on. Every phone keeps a copy of balances and utang.
- Main risk: some phones may block direct connections without data. To be tested first.

## Online setup: serverless on AWS
Chosen because it costs far less than an always-on server at this size (estimate: under $1 a month) and to build a real AWS project.

- App (PWA): S3 + CloudFront
- Live tables: API Gateway WebSocket
- Rules, dealing, bets, utang: Lambda, deployed as a zip file. No Docker and no ECR
- Data: DynamoDB. Every bet is saved with a condition, so two actions can't overwrite each other
- Logs and alarms: CloudWatch, plus AWS Budgets alerts
- Region: Singapore, ap-southeast-1. CloudFront certificates must be in us-east-1
- Infrastructure as code: Terraform for everything, with dev and prod
- Optional later: rebuild dev in CDK in a separate folder, to compare. Never manage the same resources with both tools
- API Gateway drops idle and long connections, so the app must reconnect quietly
- No accounts: a name plus a hidden ID per phone

### Deployment pipeline (GitHub Actions)
1. **Pull request: check only, never deploys.** Lint, type check, rules tests, build the app and Lambda zip, `terraform fmt` and `validate`, and a dev plan to review. Merging is blocked if anything fails.
2. **Merge to `main`: deploys to dev.** Apply Terraform, deploy the Lambda zip, upload the app to S3, refresh CloudFront, then run a smoke test.
3. **Release to prod: needs a manual approval.** Promote the same build that passed on dev, never a new one. Show the prod plan before approval and apply exactly that plan. Then run the smoke test.
4. **Rollback:** redeploy the previous version. Database changes must keep working with the previous version.

Rules
- Three AWS roles: read-only for plans, deploy to dev, deploy to prod. Each is limited to this repo and its own branch or environment.
- Pull requests from forks get no AWS access.
- One deployment at a time per environment.
- Third-party actions are pinned to a full commit, not a version tag.
- Upload hashed app files first, and `index.html` and `sw.js` last with no long caching.
- Prod approval uses GitHub environment reviewers if available. Otherwise prod is a manually started workflow.

## Infrastructure and security standards
Every change must follow these. If one is skipped on purpose, write down why.

**Secrets**
- Prefer having no secret at all: IAM roles for Lambda, OIDC for GitHub, no database password with DynamoDB.
- Secrets the app does need, such as a signing key, go in SSM Parameter Store as SecureString.
- Never put secrets in code, `.tfvars`, Lambda environment variables, logs or the web app. Anything shipped to a phone is public.
- Terraform state can hold secret values. Create the secret's value outside Terraform, or use write-only or ephemeral arguments, so it never reaches state.
- Keep GitHub secret scanning and push protection on. A leaked secret is replaced, not just deleted from the repo.

**Access**
- One role per Lambda, limited to exact actions and resources. No `*` actions, and any `*` resource needs a reason.
- MFA on root and on daily sign-in. No long-lived access keys.
- One AWS account, with separate state, roles and names for dev and prod. Separate accounts are the stronger option if this grows.

**Data**
- S3 is private with Block Public Access. CloudFront is the only way in.
- Encryption at rest and HTTPS everywhere, with AWS-managed keys.
- Prod database: point-in-time recovery, deletion protection and `prevent_destroy`.
- State bucket: private, encrypted, versioned, locked, and used only by the deploy and plan roles.

**App and API**
- The hidden player ID works like a password. Generate it randomly, store only its hash on the server, and never show it to other players or log it.
- Send the player token in the first WebSocket message, not in the URL.
- Lambda validates every message: sender, turn, amount and size. Room codes expire and wrong guesses are limited.
- Shuffle on the server with a secure random generator. Send each player only their own cards until showdown. Never log cards of a round still in play.
- Security headers through CloudFront, including a Content Security Policy.

**Cost: little to none (hard requirement)**
- Target: $0 while idle and under $1 a month in use, for dev and prod together. Estimates, to be checked against the first real bill.
- Use nothing that bills while idle. Not allowed without asking the owner first: EC2, RDS, ElastiCache, NAT gateway, load balancers, Fargate services, WAF, customer-managed KMS keys, Secrets Manager, provisioned concurrency, GuardDuty.
- If a best practice costs money, use the free option, and note what was given up.
- Stay inside the free monthly amounts: a few alarms, one small dashboard, Parameter Store standard tier, short log retention (7 days in dev, 14 in prod).
- Budget alerts at $1 and $5. Alerts do not stop spending, so API request limits stay low, sized for 9 players per table.
- Destroy dev when it isn't needed.
- Use the free CloudFront address, or a subdomain of a domain already owned. A new domain or Route 53 is a paid extra.

**Operations and code quality**
- Log retention set on every log group, and lifecycle rules for old files.
- Default tags on everything: project, environment, managed-by.
- Pin Terraform and provider versions, and commit the lock file.
- CI runs `tflint` and a security scanner such as Trivy or Checkov, plus a dependency check on the app.

## No-data nights
- AWS can't be reached, so one phone hosts over the hotspot.
- The game rules are one shared package that runs in Lambda and on the host's phone.
- Games and utang are saved on the phones and sent to AWS once there is internet.

## Build order
1. Connection test on the group's phones (put online in Phase 2)
2. Shared rules package for Bet Game, with tests
3. Online version on AWS: Bet Game with bets, utang and its tutorial
4. No-data hosting from a phone, then syncing to AWS
5. Tong-its (rules still to be discussed)
