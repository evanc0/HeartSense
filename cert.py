from cryptography import x509 as x
from cryptography.hazmat.primitives import hashes, serialization as s
from cryptography.hazmat.primitives.asymmetric import ec
from datetime import datetime, timedelta, timezone
from ipaddress import ip_address
from pathlib import Path
import sys

ip = ip_address(sys.argv[1])
folder = Path("tls") / str(ip)
folder.mkdir(parents=True, exist_ok=True)
root = folder / "HeartSense.crt"
now = datetime.now(timezone.utc)
if not root.exists() or x.load_der_x509_certificate(root.read_bytes()).not_valid_after_utc <= now:
    ca = ec.generate_private_key(ec.SECP256R1())
    leaf = ec.generate_private_key(ec.SECP256R1())
    def name(label):
        return x.Name([x.NameAttribute(x.NameOID.COMMON_NAME, label)])
    issuer = name("HeartSense Local CA")
    def base(key, subject, is_ca):
        return (x.CertificateBuilder().subject_name(subject).issuer_name(issuer)
            .public_key(key.public_key()).serial_number(x.random_serial_number())
            .not_valid_before(now-timedelta(days=1)).not_valid_after(now+timedelta(days=180))
            .add_extension(x.BasicConstraints(is_ca,0 if is_ca else None),True)
            .add_extension(x.KeyUsage(True,False,False,False,False,is_ca,is_ca,False,False),True)
            .add_extension(x.SubjectKeyIdentifier.from_public_key(key.public_key()),False)
            .add_extension(x.AuthorityKeyIdentifier.from_issuer_public_key(ca.public_key()),False))
    cert = (base(leaf,name(str(ip)),False)
        .add_extension(x.SubjectAlternativeName([x.IPAddress(ip),x.DNSName('localhost'),x.IPAddress(ip_address('127.0.0.1'))]),False)
        .add_extension(x.ExtendedKeyUsage([x.ExtendedKeyUsageOID.SERVER_AUTH]),False)
        .sign(ca,hashes.SHA256()))
    (folder/'server.pem').write_bytes(cert.public_bytes(s.Encoding.PEM))
    (folder/'server.key').write_bytes(leaf.private_bytes(s.Encoding.PEM,s.PrivateFormat.PKCS8,s.NoEncryption()))
    root.write_bytes(base(ca,issuer,True).sign(ca,hashes.SHA256()).public_bytes(s.Encoding.DER))
print(root, x.load_der_x509_certificate(root.read_bytes()).fingerprint(hashes.SHA256()).hex())
