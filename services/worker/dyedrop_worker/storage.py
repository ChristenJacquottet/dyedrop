"""Local S3 initialization. Buckets remain private until explicit M6 publishing policies."""

import os

import boto3
from botocore.exceptions import ClientError


def initialize_buckets() -> None:
    client = boto3.client("s3", endpoint_url=os.environ["S3_ENDPOINT_URL"], region_name="us-east-1")
    for bucket in ("dyedrop-private", "dyedrop-public"):
        try:
            client.head_bucket(Bucket=bucket)
        except ClientError as error:
            if error.response["Error"]["Code"] not in {"404", "NoSuchBucket"}:
                raise
            client.create_bucket(Bucket=bucket)
    print("Local storage buckets ready (private access)")
