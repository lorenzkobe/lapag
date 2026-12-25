# Lapag

A browser card game for friends, for when nobody brought the cards. "Lapag" is Filipino for "to lay down".

The app deals the cards and tracks bets and utang (who owes whom). Real money stays in cash; the app only keeps the record.

## Status

Early. The game is not built yet. What exists so far:

- `apps/connection-test`: a small page that checks whether phones can connect directly over the same Wi-Fi or hotspot, with no internet.
- `docs/game-plan.md`: game rules, architecture, and the security and cost standards.
- `docs/build-plan.md`: the build phases and progress.

## Planned setup

- An installable web app that also opens without internet.
- Online tables on AWS: S3, CloudFront, API Gateway WebSocket, Lambda and DynamoDB in Singapore (`ap-southeast-1`).
- Infrastructure in Terraform, deployed by GitHub Actions with no stored AWS keys.

This is also a project for learning AWS and Terraform by building something real.
