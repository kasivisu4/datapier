import { describe, expect, it } from 'vitest';
import { ModelError, plainProblem } from './problems';

const LM = 'http://localhost:1234/v1', OLLAMA = 'http://localhost:11434/v1', CLOUD = 'https://api.example.com/v1';
const says = (status: number, body: unknown, server = LM) => plainProblem(new ModelError(status, body), { server });

describe('What a model server refused, in plain words', () => {
  it.each([
    [{ error: { message: 'Failed to load model "qwen3-8b". Error: Model loading aborted.' } }, LM, "The model isn't loaded in LM Studio. Load it or pick another model."],
    [{ error: 'No models loaded. Please load a model in the developer page or use the `lms load` command.' }, LM, "The model isn't loaded in LM Studio. Load it or pick another model."],
    [{ error: 'Model unloaded.' }, 'http://localhost:9999/v1', "The model isn't loaded on its server. Load it or pick another model."],
  ])('says that the model is not loaded: %j', (body, server, words) => expect(says(400, body, server)).toBe(words));
  it('tells a model that is not there, or too large, from one that is not loaded', () => {
    expect(says(404, { error: { message: 'model "llama3" not found, try pulling it first' } }, OLLAMA)).toBe("Ollama doesn't have this model. Pull it or pick another model.");
    expect(says(400, { error: { message: 'Failed to load model. Error: insufficient system resources' } })).toMatch(/^The model is too large for this computer's free memory to load in LM Studio\./);
  });
  it('explains a refused reply format, a long prompt, a key and a limit', () => {
    expect(says(400, { error: "'response_format.type' must be 'json_schema' or 'text'" })).toMatch(/^LM Studio doesn't accept the reply format/);
    expect(says(400, { error: 'Trying to keep the first 9000 tokens when context the overflows. n_ctx is 4096' })).toMatch(/too long for the model as it is loaded/);
    expect(says(401, { error: { message: 'Incorrect API key' } }, CLOUD)).toMatch(/API key/);
    expect(says(429, 'slow down', CLOUD)).toMatch(/busy/);
    expect(says(500, 'oops', OLLAMA)).toBe('Something went wrong inside Ollama. Retry, or restart it.');
  });
  it.each(['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed'])('says when it can\'t be reached: %s', (message) => {
    expect(plainProblem(new TypeError(message), { server: LM, page: 'http://localhost:5178' })).toBe("DataPier can't reach LM Studio. Check that it is running with CORS turned on, then retry.");
    expect(plainProblem(new TypeError(message), { server: CLOUD, page: 'https://datapier.example' })).toMatch(/^DataPier can't reach the model server\. Check that it is running/);
    // Chrome asks before a website may reach this computer, and a refusal looks the same.
    expect(plainProblem(new TypeError(message), { server: LM, page: 'https://datapier.example' })).toMatch(/can't reach LM Studio.*Local network/);
  });
  it('says when it took too long, and nothing when it knows nothing plainer', () => {
    expect(plainProblem(new DOMException('signal timed out', 'TimeoutError'), { server: LM })).toMatch(/took too long/);
    expect(plainProblem(new Error('The model did not return valid JSON.'), { server: LM })).toBeNull();
    expect(says(400, { error: 'bad' })).toBeNull();
  });
  it('keeps the server\'s own words', () => expect(new ModelError(400, { error: 'bad' }).message).toBe('The model server answered 400: {"error":"bad"}'));
});
