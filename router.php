<?php
// Router for local development: php -S localhost:8000 router.php
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = rawurldecode($path);
$root = realpath(__DIR__);

if ($path === '/') {
  readfile($root . '/index.html');
  return true;
}

$file = realpath($root . $path);
if ($file === false || !str_starts_with($file, $root . DIRECTORY_SEPARATOR)) {
  http_response_code(404);
  readfile($root . '/404.html');
  return true;
}

$rel = str_replace(DIRECTORY_SEPARATOR, '/', substr($file, strlen($root) + 1));
$parts = explode('/', $rel);
foreach ($parts as $part) {
  if (str_starts_with($part, '.')) {
    http_response_code(403);
    return true;
  }
}
if (in_array($parts[0], ['cl-data', 'data', 'api'], true) && $rel !== 'api/index.php') {
  http_response_code(403);
  return true;
}
if ($rel === 'api/index.php') {
  require $file;
  return true;
}
if (is_file($file) && !str_ends_with(strtolower($file), '.php')) {
  return false;
}

http_response_code(404);
readfile($root . '/404.html');
return true;
