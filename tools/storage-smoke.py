"""Live S3 persistence and anonymous-access probe; separate from CPU checks."""

import os
from uuid import uuid4

import boto3
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import ClientError

endpoint = os.environ["S3_ENDPOINT_URL"]
client = boto3.client("s3", endpoint_url=endpoint, region_name="us-east-1")
key = f"m0-probes/{uuid4()}.txt"
body = b"dyedrop persisted object probe"
try:
    client.put_object(Bucket="dyedrop-private", Key=key, Body=body)
    second = boto3.client("s3", endpoint_url=endpoint, region_name="us-east-1")
    assert second.get_object(Bucket="dyedrop-private", Key=key)["Body"].read() == body
    anonymous = boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name="us-east-1",
        config=Config(signature_version=UNSIGNED),
    )
    try:
        anonymous.get_object(Bucket="dyedrop-private", Key=key)
        raise AssertionError("Private object allowed anonymous access")
    except ClientError as error:
        assert error.response["ResponseMetadata"]["HTTPStatusCode"] == 403
    print(
        "PASS live: object survives client reconnect; anonymous private read is denied"
    )
finally:
    client.delete_object(Bucket="dyedrop-private", Key=key)
