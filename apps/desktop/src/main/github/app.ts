import { app } from 'electron';

// The "Rigbox" GitHub App that publishing signs in as. The client ID is public (the device flow needs
// no secret); the app asks only for "Contents: read and write" on the repositories a user picks.
// Development builds can point at another app with RIGBOX_GITHUB_CLIENT_ID and RIGBOX_GITHUB_APP.
const dev = (name: string) => (app.isPackaged ? undefined : process.env[name]);

export const GITHUB_APP = {
  clientId: dev('RIGBOX_GITHUB_CLIENT_ID') ?? 'Iv23liloVRVkYDzQOvXB',
  slug: dev('RIGBOX_GITHUB_APP') ?? 'rigbox-publish',
};
