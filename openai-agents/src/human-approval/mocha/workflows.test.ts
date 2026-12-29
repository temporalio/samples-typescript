import { TestWorkflowEnvironment } from '@temporalio/testing';
import { after, before, describe, it } from 'mocha';
import { Worker } from '@temporalio/worker';
import { OpenAIAgentsPlugin } from '@temporalio/openai-agents';
import * as activities from '../activities';
import assert from 'assert';
import { FakeModelProvider, textResponse, toolCallResponse } from './fake-model';
import { approvalWorkflow } from '../workflows';

describe('openai-agents/human-approval workflow scenarios', function () {
  this.timeout(60_000);

  let testEnv: TestWorkflowEnvironment;

  before(async () => {
    testEnv = await TestWorkflowEnvironment.createLocal();
  });

  after(async () => {
    await testEnv?.teardown();
  });

  async function makeWorker(taskQueue: string, responses: ReturnType<typeof textResponse>[]) {
    const provider = new FakeModelProvider(responses);
    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue,
      workflowsPath: require.resolve('../workflows'),
      activities,
      plugins: [new OpenAIAgentsPlugin({ modelProvider: provider })],
      bundlerOptions: {
        webpackConfigHook: (config) => ({
          ...config,
          resolve: {
            ...config.resolve,
            conditionNames: ['require', 'browser', 'default'],
          },
        }),
      },
    });
    return { worker, provider };
  }

  // The dangerousAction results that were sent back to the model after the run resumed.
  function actionResults(provider: FakeModelProvider) {
    return provider.model.requests
      .flatMap((req) => (Array.isArray(req.input) ? req.input : []))
      .filter((item) => item.type === 'function_call_result' && item.name === 'dangerousAction');
  }

  it('approvalWorkflow: interruption produced, approval signal triggers continueAsNew, resumed run completes', async () => {
    const taskQueue = 'test-human-approval';

    // Two model turns total across both workflow runs:
    //   Turn 1 (original run): model requests dangerousAction → needsApproval interruption
    //   Turn 2 (resumed run after continueAsNew): tool executed, result returned to model → final text
    const { worker, provider } = await makeWorker(taskQueue, [
      toolCallResponse('dangerousAction', { reason: 'demo' }),
      textResponse('Action completed successfully.'),
    ]);

    const result = await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start(approvalWorkflow, {
        args: [{}],
        workflowId: 'test-human-approval-' + Date.now(),
        taskQueue,
      });

      await handle.signal('approve');
      return handle.result();
    });

    assert.deepStrictEqual(result, { text: 'Action completed successfully.' });

    const results = actionResults(provider);
    assert.strictEqual(results.length, 1, 'the model should receive exactly one dangerousAction result');
    assert.ok(JSON.stringify(results).includes('did: demo'), 'an approved action should run');
  });

  it('approvalWorkflow: reject signal resumes the run without executing the action', async () => {
    const taskQueue = 'test-human-approval-reject';
    const { worker, provider } = await makeWorker(taskQueue, [
      toolCallResponse('dangerousAction', { reason: 'demo' }),
      textResponse('The action was denied.'),
    ]);

    const result = await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start(approvalWorkflow, {
        args: [{}],
        workflowId: 'test-human-approval-reject-' + Date.now(),
        taskQueue,
      });

      await handle.signal('reject');
      return handle.result();
    });

    assert.deepStrictEqual(result, { text: 'The action was denied.' });

    const results = actionResults(provider);
    assert.strictEqual(results.length, 1, 'the model should be told about the rejection');
    assert.ok(!JSON.stringify(results).includes('did: demo'), 'a rejected action should not run');
  });

  it('approvalWorkflow: no answer before the timeout denies the action', async () => {
    const taskQueue = 'test-human-approval-timeout';
    const { worker, provider } = await makeWorker(taskQueue, [
      toolCallResponse('dangerousAction', { reason: 'demo' }),
      textResponse('The action was denied.'),
    ]);

    const result = await worker.runUntil(
      testEnv.client.workflow.execute(approvalWorkflow, {
        args: [{ approvalTimeoutMs: 1_000 }],
        workflowId: 'test-human-approval-timeout-' + Date.now(),
        taskQueue,
      }),
    );

    assert.deepStrictEqual(result, { text: 'The action was denied.' });

    const results = actionResults(provider);
    assert.strictEqual(results.length, 1, 'the model should be told about the rejection');
    assert.ok(!JSON.stringify(results).includes('did: demo'), 'an unanswered action should not run');
  });
});
