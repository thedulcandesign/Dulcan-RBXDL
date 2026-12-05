# Dulcan RBXDL

Roblox asset downloader, local converters and 3D viewer.

## Source backup

All 20 source files from the production deployment `dpl_C3HHLndet5uBzRjA97DXfRC3dkEz` were recovered and checked against their original Vercel SHA-1 digests before upload. No user-uploaded assets or environment variable values were included.

## Deployment

Connect this private repository to the existing Vercel project `rbxdl` (production branch `main`). Preserve the existing project settings: Framework Other, output directory `public`, and existing environment variables. Do not create a duplicate project. Keep deployment protection enabled. The current production deployment is unchanged by this backup.

## Structure

- `public/`: static frontend, 3D preview and conversion modules.
- `api/`: Vercel serverless API handlers.
- `package.json` and `vercel.json`: project configuration.

Credentials remain in Vercel Environment Variables. Never commit keys or local environment files.
