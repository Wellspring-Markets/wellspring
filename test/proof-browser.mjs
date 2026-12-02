// All browser proofs use the same installed Chrome as the release preflight.
export function proofBrowserOptions() {
  return process.env.CHROME_PATH
    ? {headless:true, executablePath:process.env.CHROME_PATH}
    : {headless:true, channel:process.env.PLAYWRIGHT_CHROME_CHANNEL || 'chrome'};
}
