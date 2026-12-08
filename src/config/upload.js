const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');

const uploadDir = path.join(__dirname, '..', '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const isCloudinaryConfigured = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    const safeBase = (path.basename(file.originalname || 'doc', ext) || 'doc')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const userId = req.user?._id ? String(req.user._id) : 'anon';
    cb(null, `${userId}_${Date.now()}_${safeBase}${ext}`);
  }
});

const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
]);

const fileFilter = (_req, file, cb) => {
  if (!allowedMimeTypes.has(file.mimetype)) {
    const err = new Error('Only JPG, PNG, WEBP images or PDF documents are allowed.');
    err.statusCode = 400;
    return cb(err);
  }
  cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB per document
    files: 5
  }
});

/**
 * Persists an uploaded Multer file to Cloudinary if credentials are configured;
 * otherwise returns the local /uploads/<filename> URL for seamless local runs.
 */
async function persistUploadedFile(file) {
  if (isCloudinaryConfigured()) {
    const result = await cloudinary.uploader.upload(file.path, {
      folder: 'sahulat/provider-docs',
      resource_type: 'auto',
      type: 'authenticated'
    });
    fs.unlink(file.path, () => {});
    return {
      url: result.secure_url,
      storageType: 'cloudinary',
      resourceType: result.resource_type,
      publicId: result.public_id,
      originalName: file.originalname
    };
  }

  return {
    url: `/uploads/${file.filename}`,
    storageType: 'local',
    publicId: file.filename,
    originalName: file.originalname
  };
}

function createPrivateDownloadUrl(document) {
  const format = path.extname(document.originalName || '').slice(1).toLowerCase();
  return cloudinary.utils.private_download_url(document.publicId, format, {
    resource_type: document.resourceType || (format === 'pdf' ? 'raw' : 'image'),
    type: 'authenticated',
    attachment: true,
    expires_at: Math.floor(Date.now() / 1000) + 300,
    secure: true
  });
}

module.exports = {
  upload,
  persistUploadedFile,
  createPrivateDownloadUrl,
  uploadDir
};
