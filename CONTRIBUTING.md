# Contributing

## Branches

- `main` holds released code. `develop` is the integration branch.
- Always create your branch from an up-to-date `develop`:

  ```sh
  git switch develop
  git pull
  git switch -c feature/<short-name>
  ```

- Branch prefixes: `feature/`, `fix/`, `chore/`, `docs/`.

## Pull requests

- Open pull requests against `develop`.
- Fill in every section of the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Write "None" where a section does not apply.
