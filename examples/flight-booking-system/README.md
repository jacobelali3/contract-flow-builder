# Flight booking and reward points

These contracts describe Booking Service coordinating Flight Service, Payment Service and Frequent Flyer Service. The files are based on the owner's supplied example system. The booking contract's 402 description and 409 response indentation have been corrected; the source files in Downloads were left unchanged.

## Test documents

- [System architecture](system-architecture.png): the complete system and databases.
- [Service relationships](system-relationships.png): the fields exchanged by the four services.
- The four YAML files below are ready to import. [The original malformed booking contract](../../tests/fixtures/openapi/booking-service-invalid.yaml) is also preserved so you can demonstrate an import error. Its 402/409 response indentation is the only correction in the importable copy.

![System architecture](system-architecture.png)

![Service relationships](system-relationships.png)

## Build it manually

Start the app with `npm install` then `npm run dev`, and open http://127.0.0.1:3000. Click **New project**, enter `Flight booking demo`, then **Create draft**. Add the four components below using **Component name → Add component**. Arrange Booking above Flight, Payment and Frequent Flyer. For each, open **Define contract**, select its file with **OpenAPI file**, then click **Add contract**. The contract title, version, operation and fields are extracted automatically; leave the optional contract name blank to use the document title.

| Component | File | Imported operation |
| --- | --- | --- |
| Booking Service | [booking-service.yaml](booking-service.yaml) | `createBooking` |
| Flight Service | [flight-service.yaml](flight-service.yaml) | `getFlightAvailability` |
| Payment Service | [payment-service.yaml](payment-service.yaml) | `processPayment` |
| Frequent Flyer Service | [frequent-flyer-service.yaml](frequent-flyer-service.yaml) | `awardPoints` |

## Demonstrate mappings and a real source gap

Open Booking Service's `createBooking` flow and click **Create execution flow**. Add calls to `getFlightAvailability`, `processPayment`, then `awardPoints`, using **Provider operation → Add service call**.

Add these field bindings:

| Source | Target |
| --- | --- |
| Input · flightId | getFlightAvailability · flightId |
| getFlightAvailability · amountMinor | processPayment · amountMinor |
| getFlightAvailability · currency | processPayment · currency |
| Input · paymentMethodToken | processPayment · paymentMethodToken |
| Input · customerId | awardPoints · customerId |
| getFlightAvailability · distanceMiles | awardPoints · distanceMiles |
| Input · flightId | Output · flightId |
| processPayment · paymentId | Output · paymentId |
| awardPoints · pointsAwarded | Output · pointsAwarded |

Open **Review**. `bookingId` has no established source for Payment, Frequent Flyer or Booking's own response. The application shows missing-source diagnostics and disables **Submit for review**. This is deliberate: the contracts require the ID but do not describe the internal step that creates it before payment. Returning a bookingId from Payment does not prove where Payment's required input came from.

For a real design, explicitly model the internal booking-creation capability and its output before supplying that ID to downstream calls. Do not map an unrelated string merely to make validation pass. Availability decisions, decline paths, points calculations and numeric value constraints are separate design concerns; this example tests interface mappings and source evidence.

Importing alone does not create calls or prove implementation behavior. Original YAML remains attached to its owner, and **Download original definition** preserves its source text.

## Give the documents to an MCP agent

First configure MCP with `draft` scope using the [README agent guide](../../README.md#agent-guide). Create a project in the browser and obtain its project ID. Give a local MCP-capable LLM access to this repository, or attach the two diagrams and four importable YAML files. Use this prompt, replacing the bracketed values:

```text
Build the supplied flight-booking architecture as a draft in Contract Visualiser.

Repository: [absolute checkout path]
Project ID: [projectId]
Documents: examples/flight-booking-system/

Read the example README, both diagrams and all four YAML contracts. Use the
corrected booking-service.yaml in this folder. The original malformed booking
contract is preserved under tests/fixtures/openapi for a separate error demo.

Connect to the configured Contract Visualiser MCP server and verify access
with get_architecture. If access is unavailable, report the blocker.

Create a fresh draft from the approved baseline. Create Booking Service,
Flight Service, Payment Service and Frequent Flyer Service. Import each
matching YAML through apply_operations using contract.importOpenApi with
its raw definition, owning componentId, a fresh id and imported ownership.
Keep the original contract text unchanged. Read back the resulting operation
and field IDs instead of guessing them.

Create the createBooking execution flow. Add calls in this order:
getFlightAvailability, processPayment, awardPoints. Add the control edges
and the field mappings listed in the example README. Use small batches
with the current expectedRevision and unique requestIds.

Read get_preview. Deliberately leave bookingId unresolved: these documents
do not establish its producer before Payment and Frequent Flyer need it.
Do not invent a producer or map another string merely to pass validation.
Show the missing-source diagnostics and explain why review is blocked.
Leave the draft visible in the browser for my demo. Report the draft ID,
revision, imported contracts, mappings and unresolved bookingId sources.
Do not publish or bypass validation. Do not modify application source or
write database records to simulate an MCP edit.
```

For the recording, show the imported operations, the three calls, one fare or distance mapping, then **Review** with the bookingId findings and disabled **Submit for review**. Import alone is not expected to flag missing internal logic; the diagnostic appears after the execution flow declares the calls that need that data.
