import { getCACertificates, setDefaultCACertificates } from 'node:tls';

export const trustSystemCertificates = (): void => {
  setDefaultCACertificates([
    ...new Set([
      ...getCACertificates('default'),
      ...getCACertificates('system'),
    ]),
  ]);
};
