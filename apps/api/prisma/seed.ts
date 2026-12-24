// Never provision real identities, reset credentials or grant memberships from a seed.
throw new Error('Automatic account seeding is disabled. Use isolated test fixtures or individual provisioning.');
