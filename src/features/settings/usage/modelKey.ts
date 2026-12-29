/** One model of one provider: two may have one that is called the same. */
export const modelKey = (provider: string, model: string) => `${provider} ${model}`;
