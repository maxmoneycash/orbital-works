"""NASA's Christmas Tree Cluster, as sharp as the picture it was made from.

    python tree.py DIR OUT.png        DIR has ngc2264.tif, xray.tif (Chandra) and cone.jpg (NOIRLab noao-04493)

NASA's green tree (19 December 2023) is 3,000 pixels wide. Its gas is a picture
taken at Kitt Peak that is 7,875 wide. Here that one is laid under NASA's, turned
as NASA turned it, and given NASA's colours; the lights on the tree, young stars
that Chandra saw in X-rays, are taken from NASA's as they are.

X-ray: NASA/CXC/SAO; optical: T.A. Rector (NRAO/AUI/NSF and NOIRLab/NSF/AURA)
and B.A. Wolpa (NOIRLab/NSF/AURA), CC BY 4.0; infrared: 2MASS/UMass/IPAC-Caltech/
NASA/NSF; image processing: NASA/CXC/SAO/L. Frattare & J. Major.
"""
import sys
import cv2, numpy as np
src, out = sys.argv[1:3]; BOX = (225, 85, 1064, 1330); W, H = 8064, 10080      # of NASA's picture at 1500 across: left, top, width, height
nasa = cv2.imread(f'{src}/ngc2264.tif'); cone = cv2.imread(f'{src}/cone.jpg'); A = cv2.resize(nasa, (1500, 1500), interpolation=cv2.INTER_AREA)

# Where one lies on the other: by the stars they share.
k = 1600 / cone.shape[1]; B = cv2.resize(cone, None, fx=k, fy=k, interpolation=cv2.INTER_AREA); g = lambda x: cv2.createCLAHE(3, (8, 8)).apply(cv2.cvtColor(x, cv2.COLOR_BGR2GRAY)); s = cv2.SIFT_create(12000)
ka, da = s.detectAndCompute(g(A), None); kb, db = s.detectAndCompute(g(B), None); good = [p for p, q in cv2.BFMatcher().knnMatch(db, da, k=2) if p.distance < .75 * q.distance]
P, Q = np.float32([kb[q.queryIdx].pt for q in good]), np.float32([ka[q.trainIdx].pt for q in good]); M, inl = cv2.estimateAffine2D(P, Q, ransacReprojThreshold=2.5, maxIters=20000, confidence=.999); ok = inl[:, 0] > 0; print('stars shared', int(ok.sum()), 'off by', round(float(np.abs(P[ok] @ M[:, :2].T + M[:, 2] - Q[ok]).mean()), 2), 'of 1500')

# NASA's colours for the gas, learned where both have it (stars taken out).
seen = cv2.warpAffine(np.full(B.shape[:2], 255, np.uint8), M, (1500, 1500)); C = cv2.warpAffine(B, M, (1500, 1500), flags=cv2.INTER_AREA); calm = lambda x: cv2.GaussianBlur(cv2.medianBlur(x, 15), (0, 0), 2).astype(np.float32) / 255; a, c = calm(A), calm(C); m = cv2.erode(seen, np.ones((41, 41), np.uint8)) > 250
terms = lambda x: np.concatenate([x, x ** 2, x[..., :1] * x[..., 1:2], x[..., 1:2] * x[..., 2:], x[..., :1] * x[..., 2:], np.sqrt(x + 1e-3), np.ones_like(x[..., :1])], -1); X, Y = terms(c)[m], a[m]; w = .25 + Y.max(1, keepdims=True) * 3; K = np.linalg.lstsq(X * w, Y * w, rcond=None)[0]; print('colours off by', np.abs(X @ K - Y).mean(0).round(3))
ramp = lambda p, q, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - p) / (q - p), 0, 1))
def paint(n): f = n.astype(np.float32) / 255; w = ramp(.66, .92, f.min(2))[..., None]; return np.clip(terms(f) @ K, 0, 1) * (1 - w) + f * w
# What is still different between the two over long distances (each has a sky of its own) is evened out, so that there is no seam.
even = np.where(m[..., None], a - np.clip(terms(c) @ K, 0, 1), 0).astype(np.float32); far = m.astype(np.float32); soft = lambda x: cv2.GaussianBlur(x, (0, 0), 26); even = soft(even) / np.maximum(soft(far), .02)[..., None]
have = cv2.GaussianBlur(cv2.erode(seen, np.ones((61, 61), np.uint8)), (0, 0), 14)
# The lights on the tree: small, and of a colour that no gas here has.
t = A.astype(np.float32) / 255; back = cv2.GaussianBlur(cv2.medianBlur(A, 21), (0, 0), 3).astype(np.float32) / 255; d = np.clip(t - back, 0, 1); lit = ramp(.10, .30, np.maximum(d[..., 0] - .45 * d[..., 1], d[..., 2] - .75 * d[..., 1])); lit = cv2.GaussianBlur(cv2.dilate(lit, np.ones((3, 3), np.uint8)), (0, 0), 1.2)

# The same at full size, a strip at a time; past the edge of the sharp one, and for the lights, NASA's own.
z = W / BOX[2]; T = np.float32([[z, 0, -BOX[0] * z], [0, z, -BOX[1] * z]]); onto = lambda N: np.c_[T[:, :2] @ N[:, :2], T[:, :2] @ N[:, 2] + T[:, 2]].astype(np.float32); full = np.zeros((H, W, 3), np.uint8)
big, half, one = onto(np.float32([[M[0, 0] * k, M[0, 1] * k, M[0, 2]], [M[1, 0] * k, M[1, 1] * k, M[1, 2]]])), onto(np.float32([[.5, 0, 0], [0, .5, 0]])), onto(np.float32([[1, 0, 0], [0, 1, 0]]))
for y in range(0, H, 504):
    at = lambda im, N, how=cv2.INTER_LINEAR: cv2.warpAffine(im, np.c_[N[:, :2], N[:, 2] - [0, y]].astype(np.float32), (W, 504), flags=how)
    e = (at(have, one).astype(np.float32) / 255)[..., None]; sharp = np.clip(paint(at(cone, big, cv2.INTER_CUBIC)) + at(even, one), 0, 1); theirs = np.clip(at(nasa, half, cv2.INTER_CUBIC).astype(np.float32) / 255, 0, 1); q = at(lit, one)[..., None]
    sharp = sharp * (1 - q) + np.maximum(sharp, theirs) * q; full[y:y + 504] = (np.clip(sharp * e + theirs * (1 - e), 0, 1) * 255 + .5).astype(np.uint8)
cv2.imwrite(out, full, [cv2.IMWRITE_PNG_COMPRESSION, 3]); print(out, full.shape)
