# Lapag

Before doing anything, read both files:

1. `docs/game-plan.md`: game rules, architecture, pipeline, security and cost standards.
2. `docs/build-plan.md`: the phases and how to teach them. Start at the current phase in its Progress table.

These are agreed plans. Key points:

- Infrastructure is Terraform, not CDK. Don't suggest switching.
- The owner is learning and writes the Terraform. Explain, hint and review, one step at a time. Don't edit `infra/` or give a full solution unless asked.
- Never run `terraform apply` or `terraform destroy`. The owner runs them.
- The repo is meant to be public. Never print or commit keys, state files, secret `.tfvars` or `.env` files.
