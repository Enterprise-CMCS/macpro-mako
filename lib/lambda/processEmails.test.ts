import { SendEmailCommand, SESClient } from "@aws-sdk/client-ses";
import { SQSClient } from "@aws-sdk/client-sqs";
import { Context } from "aws-lambda";
import * as emailLib from "libs/email";
import * as os from "libs/opensearch-lib";
import { KafkaEvent, KafkaRecord, opensearch } from "shared-types";
import * as sharedUtils from "shared-utils";
import { beforeEach, describe, expect, it, MockInstance, vi } from "vitest";

import { handler, processAndSendEmails, sendEmail, validateEmailTemplate } from "./processEmails";

let sesSendSpy: MockInstance;
let sqsSendSpy: MockInstance;

beforeEach(() => {
  sesSendSpy = vi.spyOn(SESClient.prototype, "send").mockResolvedValue({
    $metadata: { httpStatusCode: 200 },
  } as never);
  sqsSendSpy = vi.spyOn(SQSClient.prototype, "send").mockResolvedValue({} as never);
});

describe("waiver package action recipients", () => {
  const config = {
    emailAddressLookupSecretName: "test-waiver-emails",
    applicationEndpointUrl: "https://onemac.example.com/",
    osDomain: "https://search.example.com",
    region: "us-east-1",
    DLQ_URL: "test-dlq",
    userPoolId: "test-pool",
    configurationSetName: "test-config",
    isDev: false,
  };
  const upload = {
    event: "upload-subsequent-documents",
    id: "MD-1234.R01.01",
    origin: "mako",
    timestamp: Date.parse("2026-09-11T04:00:00Z"),
    submitterName: "State Submitter",
    submitterEmail: "state@example.com",
    additionalInformation: null,
    attachments: {},
  } as const;

  beforeEach(() => {
    vi.spyOn(emailLib, "getAllStateUsersFromOpenSearch").mockResolvedValueOnce([]);
    vi.spyOn(sharedUtils, "getSecret").mockResolvedValueOnce(
      JSON.stringify({
        sourceEmail: "sender@example.com",
        osgEmail: ["Review Group <srt@example.com>"],
      }),
    );
  });

  it.each([
    {
      authority: "1915(b)",
      expected: ["Test CPOC <cpoc@example.com>", "Test SRT <srt@example.com>"],
    },
    {
      authority: "1915(c)",
      expected: ["Review Group <srt@example.com>", "Test CPOC <cpoc@example.com>"],
    },
  ])("sends the $authority notification once per mailbox", async ({ authority, expected }) => {
    vi.spyOn(os, "getItemAndThrowAllErrors").mockResolvedValueOnce({
      found: true,
      _index: "main",
      _id: upload.id,
      _score: 1,
      sort: [],
      _source: {
        authority,
        actionType: "Amend",
        leadAnalystName: "Test CPOC",
        leadAnalystEmail: "cpoc@example.com",
        reviewTeam: [
          { name: "SRT Sharing CPOC Mailbox", email: "CPOC@example.com" },
          { name: "Test SRT", email: "srt@example.com" },
          { name: "Second SRT Sharing Mailbox", email: "SRT@example.com" },
        ],
      } as opensearch.main.Document,
    });

    await processAndSendEmails({ ...upload, authority }, upload.id, config);

    expect(sesSendSpy).toHaveBeenCalledTimes(2);
    const [cmsEmail, stateEmail] = sesSendSpy.mock.calls.map(
      ([command]) => (command as SendEmailCommand).input.Destination?.ToAddresses,
    );
    expect(cmsEmail).toEqual(expected);
    expect(stateEmail).toEqual(["State Submitter <state@example.com>"]);
  });

  it("still sends the 1915(b) State confirmation after the SMART roster is cleared", async () => {
    const authority = "1915(b)";
    vi.spyOn(os, "getItemAndThrowAllErrors").mockResolvedValueOnce({
      found: true,
      _index: "main",
      _id: upload.id,
      _score: 1,
      sort: [],
      _source: {
        authority,
        actionType: "Amend",
        leadAnalystName: null,
        leadAnalystEmail: null,
        reviewTeam: [],
      } as unknown as opensearch.main.Document,
    });

    await processAndSendEmails({ ...upload, authority }, upload.id, config);

    expect(sesSendSpy).toHaveBeenCalledTimes(1);
    const command = sesSendSpy.mock.calls[0][0] as SendEmailCommand;
    expect(command.input.Destination?.ToAddresses).toEqual(["State Submitter <state@example.com>"]);
  });
});

describe("process emails Handler", () => {
  it("should return 200 with a proper email", async () => {
    const params = {
      Source: "sender@example.com",
      Destination: { ToAddresses: ["recipient@example.com"] },
      Message: {
        Subject: { Data: "Mocked Email", Charset: "UTF-8" },
        Body: { Text: { Data: "This is a mocked email body.", Charset: "UTF-8" } },
      },
      ConfigurationSetName: "test-config",
    };
    const test = await sendEmail(params, "us-east-1");
    expect(test.status).toStrictEqual(200);
  });

  it("should throw an error", async () => {
    sesSendSpy.mockRejectedValueOnce(new Error("send failed"));

    const params = {
      Source: "sender@example.com",
      Destination: { ToAddresses: ["recipient@example.com"] },
      Message: {
        Subject: { Data: "Mocked Email", Charset: "UTF-8" },
        Body: { Text: { Data: "This is a mocked email body.", Charset: "UTF-8" } },
      },
      ConfigurationSetName: "test-config",
    };
    await expect(sendEmail(params, "bad-test")).rejects.toThrowError();
  });

  it("should validate the email template and throw an error for missing fields", async () => {
    const template = {
      to: "Person",
      from: "Other Guy",
      body: "body",
      // missing required 'subject' field
    };
    expect(() => validateEmailTemplate(template)).toThrowError(
      "Email template missing required fields: subject",
    );
  });

  it("should validate a complete email template without throwing", () => {
    const template = {
      to: "Person",
      from: "Other Guy",
      body: "body",
      subject: "Test Subject",
    };
    expect(() => validateEmailTemplate(template)).not.toThrow();
  });

  it("should make a handler", async () => {
    const callback = vi.fn();
    const mockEvent: KafkaEvent = {
      records: {
        "mock-topic": [
          {
            key: Buffer.from("VA").toString("base64"),
            value: Buffer.from(
              JSON.stringify({
                origin: "mako",
                event: "new-medicaid-submission",
                authority: "medicaid spa",
                proposedEffectiveDate: 1732645041557,
              }),
            ).toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "mock-topic",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };

    await handler(mockEvent, {} as Context, callback);
    expect(sesSendSpy).toHaveBeenCalledTimes(2);
  });

  it("sends one email to the submitter for a CEntra submission", async () => {
    const callback = vi.fn();
    const mockEvent: KafkaEvent = {
      records: {
        "aws.onemac.migration.cdc-0": [
          {
            key: Buffer.from("VA").toString("base64"),
            value: Buffer.from(
              JSON.stringify({
                origin: "mako",
                event: "ce-record-submitted",
                authority: "CE_HARDSHIP_EXCEPTION",
                hardshipKind: "CE_UNEMPLOYMENT",
                submitterName: "Stateuser Tester",
                submitterEmail: "mako.stateuser@gmail.com",
              }),
            ).toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "aws.onemac.migration.cdc",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };

    await handler(mockEvent, {} as Context, callback);
    expect(sesSendSpy).toHaveBeenCalledTimes(1);
    expect(sesSendSpy.mock.calls[0][0].input.Destination.ToAddresses).toEqual([
      "Stateuser Tester <mako.stateuser@gmail.com>",
    ]);
  });

  it("should not be mako therefore not do an event", async () => {
    const callback = vi.fn();
    const mockEvent: KafkaEvent = {
      records: {
        "mock-topic": [
          {
            key: Buffer.from("VA").toString("base64"),
            value: Buffer.from(
              JSON.stringify({
                origin: "not mako",
                event: "new-medicaid-submission",
                authority: "medicaid spa",
              }),
            ).toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "mock-topic",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };
    await handler(mockEvent, {} as Context, callback);
    expect(sesSendSpy).toHaveBeenCalledTimes(0);
  });

  it("should be missing a value, so nothing sent", async () => {
    const callback = vi.fn();
    const mockEvent: KafkaEvent = {
      records: {
        "mock-topic": [
          {
            key: Buffer.from("VA").toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "mock-topic",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };
    await handler(mockEvent, {} as Context, callback);
    expect(sesSendSpy).toHaveBeenCalledTimes(0);
  });

  it("should be missing an environment variable", async () => {
    const callback = vi.fn();
    delete process.env.osDomain;
    const mockEvent: KafkaEvent = {
      records: {
        "mock-topic": [
          {
            key: Buffer.from("VA").toString("base64"),
            value: Buffer.from(
              JSON.stringify({
                origin: "mako",
                event: "new-medicaid-submission",
                authority: "medicaid spa",
              }),
            ).toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "mock-topic",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };
    await expect(handler(mockEvent, {} as Context, callback)).rejects.toThrowError(
      "Missing required environment variables: osDomain",
    );
  });

  it("should send user-role emails when eventType is user-role", async () => {
    const callback = vi.fn();

    const mockEvent: KafkaEvent = {
      records: {
        "mock-topic": [
          {
            key: Buffer.from("VA").toString("base64"),
            value: Buffer.from(
              JSON.stringify({
                eventType: "user-role",
                role: "statesubmitter",
                status: "pending",
                territory: "CA",
                fullName: "Mock Name",
                email: "mock@email.com",
                doneBy: "done by",
                doneByEmail: "doneby@email.com",
              }),
            ).toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "mock-topic",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };

    await handler(mockEvent, {} as Context, callback);

    expect(sesSendSpy).toHaveBeenCalledTimes(2);
  });
  it("should throw and log an error if sendUserRoleEmails fails", async () => {
    const callback = vi.fn();
    const error = new Error("Error");
    vi.spyOn(await import("./processUserRoleEmails"), "sendUserRoleEmails").mockRejectedValue(
      error,
    );

    const mockEvent: KafkaEvent = {
      records: {
        "mock-topic": [
          {
            key: Buffer.from("VA").toString("base64"),
            value: Buffer.from(
              JSON.stringify({
                eventType: "user-role",
                role: "statesubmitter",
                status: "pending",
                territory: "VA",
                fullName: "Mock Name",
                email: "mock@email.com",
                doneBy: "done by",
                doneByEmail: "doneby@email.com",
              }),
            ).toString("base64"),
            headers: {},
            timestamp: 1732645041557,
            offset: "0",
            partition: 0,
            topic: "mock-topic",
          } as unknown as KafkaRecord,
        ],
      },
      eventSource: "",
      bootstrapServers: "",
    };

    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handler(mockEvent, {} as Context, callback)).rejects.toThrowError();
    expect(consoleErrorSpy).toHaveBeenCalledWith("Error sending user email", error);
    expect(sesSendSpy).not.toHaveBeenCalled();
    expect(sqsSendSpy).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});
