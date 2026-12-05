/**
 * `transform` over `inputs` with at most `concurrency` at once, the results
 * in the inputs' order. Web-standard, so the publisher runs it too.
 */
export async function mapWithConcurrency<TInput, TOutput>(
  inputs: readonly TInput[],
  concurrency: number,
  transform: (input: TInput) => Promise<TOutput>,
): Promise<TOutput[]> {
  const output = new Array<TOutput>(inputs.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < inputs.length) {
      const index = nextIndex;
      nextIndex += 1;
      const input = inputs[index];
      if (input !== undefined) {
        output[index] = await transform(input);
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.max(inputs.length, 1)) },
      () => worker(),
    ),
  );
  return output;
}
