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

## Releases

1. Set the same new version in every `packages/*/package.json`, on a branch from `develop`.
2. Merge it into `develop`, then open a pull request from `develop` to `main`.
3. After that is merged, publish from an up-to-date `main`:

   ```sh
   npm login
   pnpm release
   ```

Use `pnpm release`, not `npm publish`: pnpm fills in the versions that the packages use to refer to each other.
