<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

/**
 * Generates the official A4 landscape navy/ivory/antique-gold Pet Registration Licence HTML
 * (with Authorised Officer Approval + Approval Reference + QR code, zero foil, zero digital-signature claims)
 * and renders it to PDF using the server's configured headless Chrome/Chromium or wkhtmltopdf binary.
 */
final class CertificateRenderer
{
    /**
     * @param array<string, mixed> $data
     */
    public static function renderPdfBytes(array $data): string
    {
        $html = self::buildHtml($data);
        $bin = Config::pdfRendererCmd();
        if ($bin === '' || !is_file($bin)) {
            throw new \RuntimeException(
                'PDF_RENDERER_UNAVAILABLE: Configure PDF_RENDERER_BIN (headless chromium/google-chrome or wkhtmltopdf) in .env.'
            );
        }

        $tmpDir = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'tcmc_cert_' . bin2hex(random_bytes(8));
        mkdir($tmpDir, 0700, true);
        $htmlFile = $tmpDir . DIRECTORY_SEPARATOR . 'certificate.html';
        $pdfFile = $tmpDir . DIRECTORY_SEPARATOR . 'certificate.pdf';

        try {
            file_put_contents($htmlFile, $html);
            $lower = strtolower(basename($bin));
            if (str_contains($lower, 'wkhtmltopdf')) {
                // All assets (emblem & pet photo) are base64-inlined; forbid local file reads & external links
                $cmd = [
                    $bin,
                    '--page-size', 'A4',
                    '--orientation', 'Landscape',
                    '--margin-top', '0mm',
                    '--margin-right', '0mm',
                    '--margin-bottom', '0mm',
                    '--margin-left', '0mm',
                    '--disable-javascript',
                    '--disable-local-file-access',
                    '--disable-external-links',
                    $htmlFile,
                    $pdfFile,
                ];
            } else {
                // Headless Chrome / Chromium with network egress blocked (SSRF prevention)
                $cmd = [
                    $bin,
                    '--headless=new',
                    '--disable-gpu',
                    '--no-sandbox',
                    '--disable-javascript',
                    '--disable-extensions',
                    '--disable-background-networking',
                    '--disable-sync',
                    '--disable-default-apps',
                    '--no-first-run',
                    '--mute-audio',
                    '--proxy-server=http://127.0.0.1:1',
                    '--proxy-bypass-list=<-loopback>',
                    '--print-to-pdf-no-header',
                    '--print-to-pdf=' . $pdfFile,
                    'file://' . str_replace('\\', '/', $htmlFile),
                ];
            }

            $descriptors = [
                0 => ['pipe', 'r'],
                1 => ['pipe', 'w'],
                2 => ['pipe', 'w'],
            ];
            $proc = proc_open($cmd, $descriptors, $pipes, $tmpDir);
            if (!is_resource($proc)) {
                throw new \RuntimeException('PDF_RENDER_FAILED: Could not launch PDF renderer.');
            }
            fclose($pipes[0]);
            stream_set_blocking($pipes[1], false);
            stream_set_blocking($pipes[2], false);

            // Enforce 30-second hard render timeout to prevent worker exhaustion DoS
            $deadline = microtime(true) + 30.0;
            $timedOut = false;
            while (true) {
                $status = proc_get_status($proc);
                stream_get_contents($pipes[1]);
                stream_get_contents($pipes[2]);
                if (!$status['running']) {
                    break;
                }
                if (microtime(true) >= $deadline) {
                    $timedOut = true;
                    @proc_terminate($proc, 9);
                    break;
                }
                usleep(50_000);
            }
            fclose($pipes[1]);
            fclose($pipes[2]);
            $exitCode = proc_close($proc);
            if ($timedOut) {
                throw new \RuntimeException('PDF_RENDER_FAILED: PDF renderer timed out after 30 seconds.');
            }

            if ($exitCode !== 0 || !is_file($pdfFile)) {
                throw new \RuntimeException("PDF_RENDER_FAILED: Renderer exited with code {$exitCode}.");
            }
            $bytes = file_get_contents($pdfFile);
            if ($bytes === false || !str_starts_with($bytes, '%PDF-')) {
                throw new \RuntimeException('PDF_RENDER_FAILED: Output is not a valid PDF document.');
            }
            return $bytes;
        } finally {
            @unlink($htmlFile);
            @unlink($pdfFile);
            @rmdir($tmpDir);
        }
    }

    /**
     * @param array<string, mixed> $d
     */
    public static function buildHtml(array $d): string
    {
        $e = static fn (mixed $v): string => htmlspecialchars((string)($v ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $corp = Config::corporationName();
        $dept = Config::departmentName();
        $pet = is_array($d['pet'] ?? null) ? $d['pet'] : [];
        $owner = is_array($d['owner'] ?? null) ? $d['owner'] : [];

        $photoHtml = '<div class="no-photo">NO PHOTOGRAPH<br/>ON RECORD</div>';
        $rawPhoto = (string)($pet['photoDataUrl'] ?? '');
        if ($rawPhoto !== '' && preg_match('/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+\/=\s]+$/i', $rawPhoto)) {
            $photoHtml = '<img class="pet-photo" src="' . $e($rawPhoto) . '" alt="Registered Pet Photograph"/>';
        }

        $emblemHtml = '';
        $configuredEmblem = Config::get('EMBLEM_IMAGE_PATH');
        $emblemPath = ($configuredEmblem !== '' && is_file($configuredEmblem))
            ? $configuredEmblem
            : dirname(__DIR__, 2) . '/public/assets/trichy_emblem.png';
        if (is_file($emblemPath)) {
            $b64 = base64_encode((string)file_get_contents($emblemPath));
            $emblemHtml = "data:image/png;base64,{$b64}";
        }

        $verifyUrl = (string)($d['verificationUrl'] ?? '');
        $status = strtoupper((string)($d['status'] ?? 'ACTIVE'));
        $statusClass = $status === 'ACTIVE' ? 'st-active' : 'st-inactive';
        $address = trim(implode(', ', array_filter([
            $owner['doorNo'] ?? '',
            $owner['locality'] ?? '',
            $owner['streetName'] ?? '',
            isset($owner['wardNo']) ? "Ward {$owner['wardNo']}" : '',
            isset($owner['zone']) ? "Zone {$owner['zone']}" : '',
            'Tiruchirappalli - ' . ($owner['pinCode'] ?? '620001'),
            'Tamil Nadu',
        ])));

        $issueDate = substr((string)($d['issueDateIso'] ?? ''), 0, 10);
        $expiryDate = substr((string)($d['expiryDateIso'] ?? ''), 0, 10);
        $approvalDate = substr((string)($d['approvalDateIso'] ?? $issueDate), 0, 10);

        return '<!doctype html><html lang="en"><head><meta charset="utf-8"/>'
            . '<title>' . $e($d['licenceNumber'] ?? '') . ' · Pet Registration Licence</title>'
            . '<style>'
            . '@page{size:297mm 210mm;margin:0}*{box-sizing:border-box;margin:0;padding:0}'
            . 'html,body{width:297mm;height:210mm;background:#FAF6EC;color:#0A1830;font-family:"Noto Sans",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
            . '.page{position:relative;width:297mm;height:210mm;padding:14mm 18mm;border:3mm solid #0F2342;outline:0.8mm solid #B08D3F;outline-offset:-5.5mm;overflow:hidden}'
            . '.wm{position:absolute;left:105mm;top:64mm;width:86mm;height:86mm;opacity:0.055;filter:grayscale(1)}'
            . '.hdr{display:flex;align-items:center;justify-content:space-between;border-bottom:0.5mm solid #B08D3F;padding-bottom:3mm}'
            . '.hdr img{width:24mm;height:24mm;object-fit:contain}'
            . '.hdr-mid{text-align:center;flex:1;padding:0 6mm}'
            . '.hdr-mid h1{font-family:"Noto Serif",Georgia,serif;font-size:16pt;color:#0F2342;letter-spacing:0.06em}'
            . '.hdr-mid .dept{font-size:8pt;color:#8A6A26;font-weight:700;letter-spacing:0.24em;margin-top:1mm}'
            . '.serial{text-align:right;min-width:44mm;border-left:0.3mm solid #B08D3F;padding-left:3mm}'
            . '.serial .k{font-size:6pt;font-weight:700;color:#8A6A26;letter-spacing:0.18em}'
            . '.serial .v{font-family:monospace;font-size:11pt;font-weight:700;color:#7A1E1E;margin-top:1mm}'
            . '.title{text-align:center;margin:4mm 0 5mm}'
            . '.title h2{font-family:"Noto Serif",Georgia,serif;font-size:22pt;letter-spacing:0.16em;color:#0F2342}'
            . '.title .sub{font-size:8pt;letter-spacing:0.38em;color:#8A6A26;font-weight:700;margin-top:1mm}'
            . '.body{display:grid;grid-template-columns:46mm 1fr 72mm;gap:6mm;align-items:start}'
            . '.frame{width:46mm;height:54mm;border:0.5mm solid #0F2342;padding:1.2mm;background:#fff;outline:0.2mm solid #B08D3F;outline-offset:0.8mm}'
            . '.pet-photo{width:100%;height:100%;object-fit:contain;object-position:center;background:#FAF7EE;display:block}'
            . '.no-photo{width:100%;height:100%;display:flex;align-items:center;justify-content:center;text-align:center;font-size:7pt;font-weight:700;color:#0F2342;background:#f3eee1}'
            . '.sec{font-family:"Noto Serif",Georgia,serif;font-size:7.5pt;font-weight:700;letter-spacing:0.14em;color:#0F2342;border-bottom:0.3mm solid #0F2342;padding-bottom:0.8mm;margin-bottom:2mm}'
            . '.grid{display:grid;grid-template-columns:1fr 1fr;gap:1.6mm 4mm;margin-bottom:3mm}'
            . '.fld{border-bottom:0.15mm dotted #8A6A26;padding-bottom:0.8mm}.fld.span{grid-column:1/-1}'
            . '.lbl{font-size:5.5pt;font-weight:700;color:#8A6A26;letter-spacing:0.12em;text-transform:uppercase}'
            . '.val{font-size:8.6pt;font-weight:600;color:#0A1830;margin-top:0.3mm}'
            . '.lic{border:0.5mm solid #0F2342;background:#fff}'
            . '.lic .h{background:#0F2342;color:#fff;font-family:"Noto Serif",Georgia,serif;font-size:8pt;font-weight:700;letter-spacing:0.18em;text-align:center;padding:1.8mm}'
            . '.lic .b{padding:2.5mm 3mm;display:grid;gap:2mm}'
            . '.badge{display:inline-block;padding:0.6mm 2.6mm;border-radius:0.8mm;font-size:8pt;font-weight:700;color:#fff;letter-spacing:0.15em}'
            . '.st-active{background:#1E5A3A}.st-inactive{background:#7A1E1E}'
            . '.foot{position:absolute;left:18mm;right:18mm;bottom:14mm;display:grid;grid-template-columns:30mm 1fr 44mm;gap:6mm;align-items:center}'
            . '.seal{text-align:center}.seal img{width:26mm;height:26mm;object-fit:contain}.seal div{font-size:5pt;font-weight:700;color:#0F2342;letter-spacing:0.1em;margin-top:0.8mm}'
            . '.appr{border:0.3mm solid #0F2342;border-left:1.5mm solid #B08D3F;background:#fff;padding:2.2mm 3mm}'
            . '.appr-h{font-family:"Noto Serif",Georgia,serif;font-size:6.5pt;font-weight:700;color:#0F2342;letter-spacing:0.16em;border-bottom:0.2mm solid #B08D3F;padding-bottom:0.8mm;margin-bottom:1.2mm}'
            . '.appr-row{font-size:7.4pt;line-height:1.45}.appr-row span{color:#8A6A26;font-weight:700;font-size:6pt;text-transform:uppercase;display:inline-block;width:28mm}'
            . '.appr-note{font-size:5.4pt;color:#3a4659;margin-top:1mm}'
            . '.qr{text-align:center;border:0.3mm solid #0F2342;background:#fff;padding:2mm}'
            . '.qr .url{font-family:monospace;font-size:4.8pt;word-break:break-all;color:#0F2342;margin-top:1mm}'
            . '.qr .cap{font-size:5.2pt;font-weight:800;color:#0F2342;margin-top:1mm}'
            . '</style></head><body><div class="page">'
            . ($emblemHtml !== '' ? '<img class="wm" src="' . $emblemHtml . '" alt=""/>' : '')
            . '<div class="hdr">'
            . ($emblemHtml !== '' ? '<img src="' . $emblemHtml . '" alt="Corporation Emblem"/>' : '<div></div>')
            . '<div class="hdr-mid"><h1>' . $e(strtoupper($corp)) . '</h1><div class="dept">' . $e(strtoupper($dept)) . '</div></div>'
            . '<div class="serial"><div class="k">LICENCE NO.</div><div class="v">' . $e($d['licenceNumber'] ?? '') . '</div></div>'
            . '</div>'
            . '<div class="title"><h2>PET REGISTRATION LICENCE</h2><div class="sub">OFFICIAL LICENCE CERTIFICATE</div></div>'
            . '<div class="body">'
            . '<div><div class="frame">' . $photoHtml . '</div><div style="text-align:center;font-size:6pt;margin-top:2mm;font-family:monospace">Ref: ' . $e($d['registrationRef'] ?? '') . '</div></div>'
            . '<div>'
            . '<div class="sec">PARTICULARS OF THE REGISTERED ANIMAL</div>'
            . '<div class="grid">'
            . '<div class="fld"><div class="lbl">Pet Name</div><div class="val">' . $e($pet['petName'] ?? '') . '</div></div>'
            . '<div class="fld"><div class="lbl">Species</div><div class="val">' . $e($pet['species'] ?? '') . '</div></div>'
            . '<div class="fld"><div class="lbl">Breed</div><div class="val">' . $e($pet['breed'] ?? '') . '</div></div>'
            . '<div class="fld"><div class="lbl">Gender</div><div class="val">' . $e($pet['gender'] ?? '') . '</div></div>'
            . '<div class="fld"><div class="lbl">Estimated Age</div><div class="val">' . $e(($pet['ageYears'] ?? '0') . ' yr ' . ($pet['ageMonths'] ?? '0') . ' mo') . '</div></div>'
            . '<div class="fld"><div class="lbl">Colour</div><div class="val">' . $e($pet['colour'] ?? '') . '</div></div>'
            . '<div class="fld"><div class="lbl">Identifying Marks</div><div class="val">' . $e($pet['identificationMark'] ?? 'None recorded') . '</div></div>'
            . '<div class="fld"><div class="lbl">Microchip No.</div><div class="val">' . $e(($pet['microchipNumber'] ?? '') !== '' ? $pet['microchipNumber'] : 'Not applicable') . '</div></div>'
            . '</div>'
            . '<div class="sec">PARTICULARS OF THE REGISTERED OWNER</div>'
            . '<div class="grid">'
            . '<div class="fld span"><div class="lbl">Registered Owner Full Name</div><div class="val">' . $e($owner['fullName'] ?? '') . '</div></div>'
            . '<div class="fld span"><div class="lbl">Registered Residential Address</div><div class="val">' . $e($address) . '</div></div>'
            . '</div>'
            . '</div>'
            . '<div class="lic"><div class="h">LICENCE PARTICULARS</div><div class="b">'
            . '<div><div class="lbl">Unique Licence Number</div><div class="val" style="font-family:monospace;color:#7A1E1E;font-size:11pt">' . $e($d['licenceNumber'] ?? '') . '</div></div>'
            . '<div><div class="lbl">Registration Reference</div><div class="val" style="font-family:monospace">' . $e($d['registrationRef'] ?? '') . '</div></div>'
            . '<div><div class="lbl">Date of Issue</div><div class="val">' . $e($issueDate) . '</div></div>'
            . '<div><div class="lbl">Date of Expiry</div><div class="val">' . $e($expiryDate) . '</div></div>'
            . '<div><div class="lbl">Licence Status</div><div style="margin-top:1mm"><span class="badge ' . $statusClass . '">' . $e($status) . '</span></div></div>'
            . '<div><div class="lbl">Issuing Authority</div><div class="val" style="font-size:7pt">' . $e("{$dept}, {$corp}") . '</div></div>'
            . '</div></div>'
            . '</div>'
            . '<div class="foot">'
            . '<div class="seal">' . ($emblemHtml !== '' ? '<img src="' . $emblemHtml . '" alt="Authority Seal"/>' : '') . '<div>OFFICIAL AUTHORITY SEAL</div></div>'
            . '<div class="appr"><div class="appr-h">AUTHORISED OFFICER APPROVAL</div>'
            . '<div class="appr-row"><span>Approved by</span><strong>' . $e($d['officerName'] ?? '') . '</strong></div>'
            . '<div class="appr-row"><span>Designation</span><strong>' . $e($d['officerDesignation'] ?? '') . '</strong></div>'
            . '<div class="appr-row"><span>Authority</span><strong>' . $e("{$dept}, {$corp}") . '</strong></div>'
            . '<div class="appr-row"><span>Approval Date</span><strong>' . $e($approvalDate) . '</strong> &nbsp;&nbsp; <span style="width:auto">Approval Ref.</span> <strong style="font-family:monospace">' . $e($d['approvalReference'] ?? '') . '</strong></div>'
            . '<div class="appr-note">Issued following official verification and approval. Confirm authenticity and live status via the verification portal.</div></div>'
            . '<div class="qr"><div class="cap">VERIFY LICENCE AUTHENTICITY</div><div class="url">' . $e($verifyUrl) . '</div></div>'
            . '</div></div></body></html>';
    }
}
