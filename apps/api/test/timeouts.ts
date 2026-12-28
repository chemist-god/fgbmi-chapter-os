// Integration tests start the whole API and use a real database; 5 seconds is too short on a slow
// or busy computer and shows up as failures that are not real.
jest.setTimeout(60_000);
