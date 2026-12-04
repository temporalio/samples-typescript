import { GreetInput, GreetOutput } from '../api';

export async function createGreeting(input: GreetInput): Promise<GreetOutput> {
  return { message: `Hello, ${input.name}!` };
}
