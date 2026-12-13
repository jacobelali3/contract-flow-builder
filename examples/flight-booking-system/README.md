# Flight booking and reward points

These contracts describe Booking Service coordinating Flight Service, Payment Service and Frequent Flyer Service. The files are based on the owner's supplied example system. The booking contract's 402 description and 409 response indentation have been corrected; the source files in Downloads were left unchanged.

## Import

Create a project and draft. Add the four components below. For each, open **Define contract**, select its file with **OpenAPI file**, then click **Add contract**. The contract title, version, operation and fields are extracted automatically; leave the optional contract name blank to use the document title.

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
