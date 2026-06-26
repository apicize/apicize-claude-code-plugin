# Apicize Claude Skill

This skill enables Claude to interact with [Apicize](https://www.apicize.com), an HTTP testing tool.

* Apicize workbook files are stored in JSON files using the [Apicize schema](#apicize-file-schema)
* Apicize workbook files contain **Requests**, **Request Groups**, **Data Sets** (injectable multi-row data), **Scenarios** (name/value pairs), **Authorizations** (API keys, OAuth2 client credentials, basic authentication), **Certificates** and **Proxies***
* Apicize workbook files, by default, are stored in the user's Documents folder in a directory called `apicize` using a file extension of `.apicize`
* An optional separate workbook file containing private parameters can be stored using an extension of `.apicize-priv`
* Global parameters are stored in a file in the user's configuration directory in `.config/apicize/globals.json`
* A command line runner called [`apicize-run`](#apicize-command-line-test-runner) can be used to launch tests; if not in the path, prompt the user for location

## Supported functionality

* Interactively create and edit Apicize workbooks, private parameter files, and global parameters; including listing and searching for entries
* Launch Apicize workbook tests, optionally filtered by name
* Import an OpenAPI document specification and create default requests and tests for it
* Interactively add new tests to existing requests

## File Storage

Apicize Workbook, Private Parameter and Global Parameter files all use the [Apicize schema](#apicize-file-schema)

* Workbook files are not encrypted at rest
* Private Parameter files are optionally encrypted at rest and can be decrypted by using the CLI `--private-password` or the environment variable **APICIZE_PRIVATE_PWD**
* Global Parameter files are optionally encrypted at rest and can be decrypted by using the CLI `--vault-password` or the environment variable **APICIZE_VAULT_PWD**

### Encryption

Neither Private nor Global Parameter files contain Requests or Request Groups.  Values are encrypted using AES-256-GCM and stored as Base64 (standard alphabet, **with** padding).

The format of encrypted data is as follows:

Base64([Nonce (12 bytes)] + [Salt (16 bytes)] + [Checksum (32 bytes)] + [AES-256-GCM ciphertext + 16-byte GCM auth tag])

* Salt: 16 random bytes (`SALT_LEN = 16`)
* Nonce: 12 random bytes (`NONCE_LEN = 12`)
* Checksum: SHA-256 hash of the plaintext data (`CHECKSUM_LEN = 32`)
* Ciphertext: AES-256-GCM encryption of the plaintext; the 16-byte GCM authentication tag is appended to the end of the ciphertext

The encryption key is derived from the password and salt using PBKDF2-HMAC-SHA256:

* Algorithm: PBKDF2-HMAC-SHA256
* Iterations: `PBKDF2_ITERATIONS = 100_000`
* Derived key length: 32 bytes (`KEY_LEN = 32`, an AES-256 key)

Reference Rust implementation:

```rust
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const CHECKSUM_LEN: usize = 32;
const KEY_LEN: usize = 32;
const PBKDF2_ITERATIONS: u32 = 100_000;

fn derive_key(password: &str, salt: &[u8]) -> Key<Aes256Gcm> {
    let mut key_bytes = [0u8; KEY_LEN];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, PBKDF2_ITERATIONS, &mut key_bytes);
    Key::<Aes256Gcm>::from(key_bytes)
}

pub fn encrypt(plaintext: &str, password: &str) -> Result<String, ApicizeError> {
    let mut rng = rand::rng();

    let mut salt = [0u8; SALT_LEN];
    rng.fill(&mut salt);

    let mut nonce_bytes = [0u8; NONCE_LEN];
    rng.fill(&mut nonce_bytes);

    let checksum = Sha256::digest(plaintext.as_bytes());

    let key = derive_key(password, &salt);
    let cipher = Aes256Gcm::new(&key);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher.encrypt(nonce, plaintext.as_bytes())?;

    // Layout: nonce || salt || checksum || ciphertext
    let mut combined = Vec::with_capacity(NONCE_LEN + SALT_LEN + CHECKSUM_LEN + ciphertext.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&salt);
    combined.extend_from_slice(&checksum);
    combined.extend_from_slice(&ciphertext);

    Ok(BASE64.encode(&combined))
}
```

### Versioning

All Apicize files should default to version 1.0

### Encrypted Entries

When a Private or Global Parameter file is encrypted, it carries a top-level `"encryption": "Aes256Gcm"` field.

Private and Global Parameter files may contain entries for Scenarios, Authorizations, Certificates or Proxies stored in encrypted format.  When encrypted, these entries will have an `id`, `name` and `data` property.  The `id` and `name` remain in the clear on this wrapper; the `data` property decodes (per the format above) to the **remaining** fields of the entry's plaintext format — that is, the entry **excluding** its `id` and `name`.

To round-trip an encrypted entry: strip `id` and `name` from the entry, encrypt the remaining JSON into `data`, and keep `id`/`name` on the wrapper.  To read one, decrypt `data` and merge the wrapper's `id`/`name` back with the decrypted fields.

## Results

Use the CLI `--report-json` to write results to a JSON file in [this format](#apicize-demo-results-example)

## Testing

Tests are written with JavaScript using the [Chai](https://www.chaijs.com/) assertion library.

Each test's success can be:

* **SUCCESS**: The URL was called successfully, and tests pasded
* **FAILURE**: The URL was called successfully, but the tests did not pass
* **ERROR**: The URL was not called successfully (bad URL, timeout) or the test has invalid JavaScript

### Default Test

By default, all requests create this test, which verifies the response status is 200 (Success):

```js
describe('status', () => {
   it('equals 200', () => {
      expect(response.status).to.equal(200)
   })
})
```

### Testing Response Body

Tests can be written to examine the response body.  JSON and XML responses are parsed and stored as `response.body.data`.

```js
describe('response', () => {
   it('includes an ID', () => {
      const data = (response.body.type == BodyType.JSON)
         ? response.body.data
         : expect.fail('Response body is not JSON')

      const id = data.id
      expect(id).not.to.be.empty
      output('id', id)
      console.info(`ID is ${id}`)
   })
})
```

or for text...

```js
describe('response', () => {
    it('equals 4', () => {
        if (response.body.type !== BodyType.Text) {
            expect.fail('response not text')
        }
        expect(response.body.text).equals('4')
    })
})
```

or to check headers...

```js
describe('response', () => {
    it('has foo header set to bar', () => {
        response.headers['foo'] = 'bar'
    })
})
```

## Apicize File Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://apicize.com/schemas/workbook.json",
  "title": "Apicize Workbook",
  "description": "Schema for Apicize workbook files (.apicize)",
  "type": "object",
  "required": ["version", "requests"],
  "additionalProperties": false,
  "properties": {
    "version": {
      "type": "number",
      "description": "Version of workbook format (should not be changed manually)"
    },
    "requests": {
      "type": "array",
      "description": "List of requests and request groups",
      "items": {
        "$ref": "#/$defs/RequestEntry"
      }
    },
    "scenarios": {
      "type": "array",
      "description": "Workbook scenarios",
      "items": {
        "$ref": "#/$defs/Scenario"
      }
    },
    "authorizations": {
      "type": "array",
      "description": "Workbook authorizations",
      "items": {
        "$ref": "#/$defs/Authorization"
      }
    },
    "certificates": {
      "type": "array",
      "description": "Workbook certificates",
      "items": {
        "$ref": "#/$defs/Certificate"
      }
    },
    "proxies": {
      "type": "array",
      "description": "Workbook proxy servers",
      "items": {
        "$ref": "#/$defs/Proxy"
      }
    },
    "data": {
      "type": "array",
      "description": "Workbook data sets",
      "items": {
        "$ref": "#/$defs/DataSet"
      }
    },
    "defaults": {
      "$ref": "#/$defs/WorkbookDefaults",
      "description": "Workbook default parameter selections"
    }
  },
  "$defs": {
    "RequestEntry": {
      "description": "Either a request or a request group",
      "oneOf": [
        { "$ref": "#/$defs/Request" },
        { "$ref": "#/$defs/RequestGroup" }
      ]
    },
    "Request": {
      "type": "object",
      "description": "An HTTP request definition",
      "required": ["id", "name", "url"],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name of the request"
        },
        "disabled": {
          "type": "boolean",
          "description": "Whether the request is disabled",
          "default": false
        },
        "key": {
          "type": "string",
          "description": "Optional key identifier"
        },
        "test": {
          "type": "string",
          "description": "JavaScript test code to run against the response"
        },
        "url": {
          "type": "string",
          "description": "Request URL (supports {{variable}} substitution)"
        },
        "method": {
          "$ref": "#/$defs/RequestMethod"
        },
        "timeout": {
          "type": "integer",
          "description": "Request timeout in milliseconds",
          "minimum": 0
        },
        "headers": {
          "type": "array",
          "description": "HTTP request headers",
          "items": {
            "$ref": "#/$defs/NameValuePair"
          }
        },
        "queryStringParams": {
          "type": "array",
          "description": "URL query string parameters",
          "items": {
            "$ref": "#/$defs/NameValuePair"
          }
        },
        "body": {
          "$ref": "#/$defs/RequestBody"
        },
        "keepAlive": {
          "type": "boolean",
          "description": "Whether to use HTTP keep-alive",
          "default": false
        },
        "acceptInvalidCerts": {
          "type": "boolean",
          "description": "Whether to accept invalid SSL certificates",
          "default": false
        },
        "numberOfRedirects": {
          "type": "integer",
          "description": "Maximum number of HTTP redirects to follow",
          "default": 10,
          "minimum": 0
        },
        "runs": {
          "type": "integer",
          "description": "Number of times to execute the request",
          "default": 1,
          "minimum": 1
        },
        "multiRunExecution": {
          "$ref": "#/$defs/ExecutionConcurrency",
          "description": "How multiple runs are executed",
          "default": "SEQUENTIAL"
        },
        "selectedScenario": {
          "$ref": "#/$defs/Selection",
          "description": "Selected scenario for this request"
        },
        "selectedAuthorization": {
          "$ref": "#/$defs/Selection",
          "description": "Selected authorization for this request"
        },
        "selectedCertificate": {
          "$ref": "#/$defs/Selection",
          "description": "Selected certificate for this request"
        },
        "selectedProxy": {
          "$ref": "#/$defs/Selection",
          "description": "Selected proxy for this request"
        },
        "selectedData": {
          "$ref": "#/$defs/Selection",
          "description": "Selected data set for this request"
        }
      }
    },
    "RequestGroup": {
      "type": "object",
      "description": "A group of requests executed together",
      "required": ["id", "name", "children"],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name of the group"
        },
        "disabled": {
          "type": "boolean",
          "description": "Whether the group is disabled",
          "default": false
        },
        "key": {
          "type": "string",
          "description": "Optional key identifier"
        },
        "children": {
          "type": "array",
          "description": "Child requests and groups",
          "items": {
            "$ref": "#/$defs/RequestEntry"
          }
        },
        "execution": {
          "$ref": "#/$defs/ExecutionConcurrency",
          "description": "How child requests are executed",
          "default": "SEQUENTIAL"
        },
        "runs": {
          "type": "integer",
          "description": "Number of times to execute the group",
          "default": 1,
          "minimum": 1
        },
        "multiRunExecution": {
          "$ref": "#/$defs/ExecutionConcurrency",
          "description": "How multiple runs are executed",
          "default": "SEQUENTIAL"
        },
        "setup": {
          "type": "string",
          "description": "JavaScript setup code to run before group execution"
        },
        "selectedScenario": {
          "$ref": "#/$defs/Selection",
          "description": "Selected scenario for this group"
        },
        "selectedAuthorization": {
          "$ref": "#/$defs/Selection",
          "description": "Selected authorization for this group"
        },
        "selectedCertificate": {
          "$ref": "#/$defs/Selection",
          "description": "Selected certificate for this group"
        },
        "selectedProxy": {
          "$ref": "#/$defs/Selection",
          "description": "Selected proxy for this group"
        },
        "selectedData": {
          "$ref": "#/$defs/Selection",
          "description": "Selected data set for this group"
        }
      }
    },
    "RequestMethod": {
      "type": "string",
      "description": "HTTP request method",
      "enum": ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]
    },
    "ExecutionConcurrency": {
      "type": "string",
      "description": "Execution concurrency mode",
      "enum": ["SEQUENTIAL", "CONCURRENT"]
    },
    "RequestBody": {
      "description": "Request body content",
      "oneOf": [
        { "$ref": "#/$defs/TextBody" },
        { "$ref": "#/$defs/JSONBody" },
        { "$ref": "#/$defs/XMLBody" },
        { "$ref": "#/$defs/FormBody" },
        { "$ref": "#/$defs/RawBody" }
      ],
      "discriminator": {
        "propertyName": "type"
      }
    },
    "TextBody": {
      "type": "object",
      "description": "Plain text request body",
      "required": ["type", "data"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "Text"
        },
        "data": {
          "type": "string",
          "description": "Text content"
        }
      }
    },
    "JSONBody": {
      "type": "object",
      "description": "JSON request body",
      "required": ["type"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "JSON"
        },
        "data": {
          "description": "Parsed JSON data (any valid JSON value)"
        },
        "formatted": {
          "type": "string",
          "description": "Formatted/pretty-printed JSON string representation"
        }
      }
    },
    "XMLBody": {
      "type": "object",
      "description": "XML request body",
      "required": ["type"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "XML"
        },
        "formatted": {
          "type": "string",
          "description": "Formatted XML string"
        }
      }
    },
    "FormBody": {
      "type": "object",
      "description": "Form-encoded request body",
      "required": ["type", "data"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "Form"
        },
        "data": {
          "type": "array",
          "description": "Form field name-value pairs",
          "items": {
            "$ref": "#/$defs/NameValuePair"
          }
        }
      }
    },
    "RawBody": {
      "type": "object",
      "description": "Raw binary request body (base64 encoded)",
      "required": ["type", "data"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "Raw"
        },
        "data": {
          "type": "string",
          "description": "Base64-encoded binary data (standard alphabet, unpadded)",
          "contentEncoding": "base64"
        }
      }
    },
    "NameValuePair": {
      "type": "object",
      "description": "A name-value pair (used for headers, query params, form fields)",
      "required": ["name", "value"],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string"
        },
        "value": {
          "type": "string"
        },
        "disabled": {
          "type": "boolean",
          "description": "Whether this pair is disabled"
        }
      }
    },
    "Selection": {
      "type": "object",
      "description": "A reference to a selected entity by ID and name",
      "required": ["id"],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "description": "ID of the selected entity"
        },
        "name": {
          "type": "string",
          "description": "Display name of the selected entity",
          "default": ""
        }
      }
    },
    "Scenario": {
      "type": "object",
      "description": "A scenario with variable definitions for parameterized testing",
      "required": ["id", "name"],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name of the scenario"
        },
        "variables": {
          "type": "array",
          "description": "Variables defined in this scenario",
          "items": {
            "$ref": "#/$defs/Variable"
          }
        }
      }
    },
    "Variable": {
      "type": "object",
      "description": "A variable with a name, type, and value",
      "required": ["name", "value"],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "description": "Variable name"
        },
        "type": {
          "type": "string",
          "description": "Variable source type",
          "enum": ["TEXT", "JSON", "FILE-JSON", "FILE-CSV"],
          "default": "TEXT"
        },
        "value": {
          "type": "string",
          "description": "Variable value (or file path for FILE-* types)"
        },
        "disabled": {
          "type": "boolean",
          "description": "Whether this variable is disabled"
        }
      }
    },
    "Authorization": {
      "description": "Authentication configuration",
      "oneOf": [
        { "$ref": "#/$defs/BasicAuth" },
        { "$ref": "#/$defs/OAuth2ClientAuth" },
        { "$ref": "#/$defs/OAuth2PkceAuth" },
        { "$ref": "#/$defs/ApiKeyAuth" }
      ],
      "discriminator": {
        "propertyName": "type"
      }
    },
    "BasicAuth": {
      "type": "object",
      "description": "HTTP Basic authentication",
      "required": ["type", "id", "name", "username", "password"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "Basic"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "username": {
          "type": "string",
          "description": "Basic auth username"
        },
        "password": {
          "type": "string",
          "description": "Basic auth password"
        }
      }
    },
    "OAuth2ClientAuth": {
      "type": "object",
      "description": "OAuth2 Client Credentials authentication",
      "required": ["type", "id", "name", "accessTokenUrl", "clientId", "clientSecret"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "OAuth2Client"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "accessTokenUrl": {
          "type": "string",
          "description": "URL to obtain access token"
        },
        "clientId": {
          "type": "string",
          "description": "OAuth2 client ID"
        },
        "clientSecret": {
          "type": "string",
          "description": "OAuth2 client secret"
        },
        "audience": {
          "type": "string",
          "description": "OAuth2 audience"
        },
        "scope": {
          "type": "string",
          "description": "OAuth2 scope"
        },
        "selectedCertificate": {
          "$ref": "#/$defs/Selection",
          "description": "Certificate to use for token request"
        },
        "selectedProxy": {
          "$ref": "#/$defs/Selection",
          "description": "Proxy to use for token request"
        },
        "sendCredentialsInBody": {
          "type": "boolean",
          "description": "Whether to send credentials in request body instead of header"
        }
      }
    },
    "OAuth2PkceAuth": {
      "type": "object",
      "description": "OAuth2 PKCE (Authorization Code with PKCE) authentication",
      "required": ["type", "id", "name", "authorizeUrl", "accessTokenUrl", "clientId"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "OAuth2Pkce"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "authorizeUrl": {
          "type": "string",
          "description": "Authorization endpoint URL"
        },
        "accessTokenUrl": {
          "type": "string",
          "description": "Token endpoint URL"
        },
        "clientId": {
          "type": "string",
          "description": "OAuth2 client ID"
        },
        "scope": {
          "type": "string",
          "description": "OAuth2 scope"
        },
        "sendCredentialsInBody": {
          "type": "boolean",
          "description": "Whether to send credentials in request body instead of header"
        }
      }
    },
    "ApiKeyAuth": {
      "type": "object",
      "description": "API Key authentication via header",
      "required": ["type", "id", "name", "header", "value"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "ApiKey"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "header": {
          "type": "string",
          "description": "Header name to send the API key in"
        },
        "value": {
          "type": "string",
          "description": "API key value"
        }
      }
    },
    "Certificate": {
      "description": "TLS client certificate configuration",
      "oneOf": [
        { "$ref": "#/$defs/PKCS12Certificate" },
        { "$ref": "#/$defs/PKCS8PEMCertificate" },
        { "$ref": "#/$defs/PEMCertificate" }
      ],
      "discriminator": {
        "propertyName": "type"
      }
    },
    "PKCS12Certificate": {
      "type": "object",
      "description": "PKCS#12 (.pfx/.p12) certificate",
      "required": ["type", "id", "name", "pfx"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "PKCS12"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "pfx": {
          "type": "string",
          "description": "Base64-encoded PKCS#12 data (standard alphabet, unpadded)",
          "contentEncoding": "base64"
        },
        "password": {
          "type": "string",
          "description": "Password for the PKCS#12 file"
        }
      }
    },
    "PKCS8PEMCertificate": {
      "type": "object",
      "description": "PKCS#8 PEM certificate with separate key",
      "required": ["type", "id", "name", "pem", "key"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "PKCS8_PEM"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "pem": {
          "type": "string",
          "description": "Base64-encoded PEM certificate data (standard alphabet, unpadded)",
          "contentEncoding": "base64"
        },
        "key": {
          "type": "string",
          "description": "Base64-encoded PKCS#8 private key data (standard alphabet, unpadded)",
          "contentEncoding": "base64"
        }
      }
    },
    "PEMCertificate": {
      "type": "object",
      "description": "PEM certificate (no separate key)",
      "required": ["type", "id", "name", "pem"],
      "additionalProperties": false,
      "properties": {
        "type": {
          "const": "PEM"
        },
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "pem": {
          "type": "string",
          "description": "Base64-encoded PEM certificate data (standard alphabet, unpadded)",
          "contentEncoding": "base64"
        }
      }
    },
    "Proxy": {
      "type": "object",
      "description": "Proxy server configuration",
      "required": ["id", "name", "url"],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "url": {
          "type": "string",
          "description": "Proxy server URL"
        }
      }
    },
    "DataSet": {
      "type": "object",
      "description": "External data set for parameterized testing",
      "required": ["id", "name", "type", "source"],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique identifier (UUID)"
        },
        "name": {
          "type": "string",
          "description": "Display name"
        },
        "type": {
          "type": "string",
          "description": "Data source type",
          "enum": ["JSON", "FILE-JSON", "FILE-CSV"]
        },
        "source": {
          "type": "string",
          "description": "Data source content (for JSON type) or file path (for FILE-* types)"
        }
      }
    },
    "WorkbookDefaults": {
      "type": "object",
      "description": "Default parameter selections for the workbook",
      "additionalProperties": false,
      "properties": {
        "selectedScenario": {
          "$ref": "#/$defs/Selection",
          "description": "Default scenario selection"
        },
        "selectedAuthorization": {
          "$ref": "#/$defs/Selection",
          "description": "Default authorization selection"
        },
        "selectedCertificate": {
          "$ref": "#/$defs/Selection",
          "description": "Default certificate selection"
        },
        "selectedProxy": {
          "$ref": "#/$defs/Selection",
          "description": "Default proxy selection"
        },
        "selectedData": {
          "$ref": "#/$defs/Selection",
          "description": "Default data set selection"
        }
      }
    }
  }
}

```


## Apicize Command Line Test Runner

```sh
Apicize CLI test runner

Usage: apicize-run [OPTIONS] <FILE>

Arguments:
  <FILE>  Name of the file to process (or - to read STDIN)

Options:
      --runs <RUNS>
          Number of times to run workbook (runs are sequential) [default: 1]
  -f, --filter <FILTER>
          Filter to select specific requests or groups by ID or name
  -o, --output <OUTPUT>
          Name of the output file name for test results (or - to write to STDOUT)
      --report-json <REPORT_JSON>
          File name for JSON report
      --report-csv <REPORT_CSV>
          File name for CSV report
  -t, --trace <TRACE>
          Name of the output file name for tracing HTTP traffic
  -g, --globals <GLOBALS>
          Global parameter ("vault") file name (overriding default location, if available)
  -d, --data <DATA>
          Name of data set entry, or relative path to seed file from input stream
      --default-scenario <DEFAULT_SCENARIO>
          Default certificate (ID or name) to use for requests
      --default-authorization <DEFAULT_AUTHORIZATION>
          Default authorization (ID or name) to use for requests
      --default-certificate <DEFAULT_CERTIFICATE>
          Default certificate (ID or name) to use for requests
      --default-proxy <DEFAULT_PROXY>
          Default proxy (ID or name) to use for requests
      --private-password <PRIVATE_PASSWORD>
          Password for Workbook private parameter file
      --vault-password <VAULT_PASSWORD>
          Password for Vault global  parameter file
      --validate
          If set, the script and arguments will be validated but tests will not be run
      --no-color
          If set, output will not use color
      --info
          Print configuration information
  -h, --help
          Print help
  -V, --version
          Print version

```

## Apicize Demo Results Example

```json
{
    "1": [
        {
            "name": "CRUD Operations (REST)",
            "executedAt": 0,
            "duration": 7271,
            "success": "SUCCESS",
            "output": null,
            "children": [
                {
                    "name": "Create quote",
                    "executedAt": 0,
                    "duration": 4017,
                    "method": "POST",
                    "url": "https://sample-api.apicize.com/quote",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Get original quote",
                    "executedAt": 4017,
                    "duration": 511,
                    "method": "GET",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Update quote to test value",
                    "executedAt": 4528,
                    "duration": 419,
                    "method": "PUT",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Get updated quote",
                    "executedAt": 4947,
                    "duration": 476,
                    "method": "GET",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Restore original quote",
                    "executedAt": 5423,
                    "duration": 558,
                    "method": "PUT",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Get restored quote",
                    "executedAt": 5981,
                    "duration": 448,
                    "method": "GET",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Delete quote",
                    "executedAt": 6430,
                    "duration": 416,
                    "method": "DELETE",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                },
                {
                    "name": "Ensure quote is deleted",
                    "executedAt": 6846,
                    "duration": 425,
                    "method": "GET",
                    "url": "https://sample-api.apicize.com/quote/43278b0d-04b7-480d-aba4-f8571074c094",
                    "success": "SUCCESS",
                    "status": 404,
                    "statusText": "Not Found",
                    "output": {
                        "id": "43278b0d-04b7-480d-aba4-f8571074c094"
                    }
                }
            ]
        },
        {
            "name": "CRUD Operations (GraphQL)",
            "executedAt": 7271,
            "duration": 0,
            "success": "SUCCESS",
            "output": null,
            "children": [
                {
                    "name": "Create quote",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Get original quote",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Update quote to test value",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Get updated quote",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Restore original quote",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Get restored quote",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Delete quote",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                },
                {
                    "name": "Ensure quote is deleted",
                    "executedAt": 7271,
                    "duration": 0,
                    "success": "SUCCESS",
                    "output": null
                }
            ]
        },
        {
            "name": "Image Rotation",
            "executedAt": 7271,
            "duration": 8825,
            "success": "SUCCESS",
            "output": null,
            "children": [
                {
                    "name": "Right",
                    "executedAt": 7271,
                    "duration": 3894,
                    "method": "POST",
                    "url": "https://sample-api.apicize.com/image/right",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": null
                },
                {
                    "name": "Flip",
                    "executedAt": 11165,
                    "duration": 2883,
                    "method": "POST",
                    "url": "https://sample-api.apicize.com/image/flip",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": null
                },
                {
                    "name": "Left",
                    "executedAt": 14048,
                    "duration": 2048,
                    "method": "POST",
                    "url": "https://sample-api.apicize.com/image/left",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": null
                }
            ]
        },
        {
            "name": "Math",
            "executedAt": 16096,
            "duration": 2129,
            "success": "ERROR",
            "output": null,
            "children": [
                {
                    "name": "Addition (using text)",
                    "executedAt": 16098,
                    "duration": 2126,
                    "method": "POST",
                    "url": "https://sample-api.apicize.com/calc",
                    "success": "SUCCESS",
                    "status": 200,
                    "statusText": "OK",
                    "output": null
                },
                {
                    "name": "Failed Subtraction (using JSON)",
                    "executedAt": 16111,
                    "duration": 1785,
                    "method": "POST",
                    "url": "https://sample-api.apicize.com/calc",
                    "success": "FAILURE",
                    "status": 200,
                    "statusText": "OK",
                    "output": null
                },
                {
                    "name": "Invalid URL",
                    "executedAt": 16128,
                    "duration": 228,
                    "success": "ERROR",
                    "error": "error sending request for url (https://sample-api.apicize.com123/calc) (https://sample-api.apicize.com123/calc)",
                    "output": null
                }
            ]
        }
    ]
}
```