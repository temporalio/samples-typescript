# DSL Interpreter Workflow

This sample demonstrates how to implement a DSL workflow, based on the [Go equivalent](https://github.com/temporalio/samples-go/tree/main/dsl). In this sample, we provide 2 sample yaml files each defines a custom workflow that can be processed by this DSL workflow sample code.

An Activity's `arguments` is a map from input field names to DSL bindings or literal strings.
For example, `arguments: { arg2: arg2, arg: result2 }` passes one object with the value of the `arg2` variable and the result of an earlier Activity stored as `result2`.

See also:

- https://github.com/Devessier/temporal-electronic-signature (implementing XState)
- https://martinfowler.com/articles/cant-buy-integration.html

### Running this sample

1. `temporal server start-dev` to start [Temporal Server](https://github.com/temporalio/cli/#installation).
1. `npm install` to install dependencies.
1. `npm run start.watch` to start the Worker.
1. In another terminal, `npm run workflow1` or `npm run workflow2` to run the Workflows accordingly

The Worker logs each Activity as it runs. When the Workflow completes, the client prints the final variables.

Example output from workflow1:

```
Final variables: {
  arg1: 'value1',
  arg2: 'value2',
  result1: '[result from activity1: value1]',
  result2: '[result from activity2: [result from activity1: value1]]',
  result3: 'activity3 received arg2: value2:\n' +
    '\n' +
    '  And received: [result from activity2: [result from activity1: value1]]'
}
```

workflow2 also binds `result4`, `result5` and `result6`.
