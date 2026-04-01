const multer = require('multer');
const path = require('path');
const fs = require('fs');

const UPLOAD_DIR = path.join(__dirname, '../../uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'models'), { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'thumbnails'), { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const isModel = ['.stl', '.obj', '.step', '.stp', '.3mf', '.iges', '.igs', '.dxf', '.dwg'].includes(ext);
    cb(null, isModel ? path.join(UPLOAD_DIR, 'models') : path.join(UPLOAD_DIR, 'thumbnails'));
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});

const fileFilter = (req, file, cb) => {
  const allowed = ['.stl', '.obj', '.step', '.stp', '.3mf', '.iges', '.igs', '.dxf', '.dwg', '.pdf', '.png', '.jpg', '.jpeg', '.zip'];
  const ext = path.extname(file.originalname).toLowerCase();
  cb(null, allowed.includes(ext));
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 500 * 1024 * 1024 } });
module.exports = { upload, UPLOAD_DIR };
