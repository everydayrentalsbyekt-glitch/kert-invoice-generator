# KERT Invoice Generator

**Open the app:** https://everydayrentalsbyekt-glitch.github.io/kert-invoice-generator/

Monthly invoice maker for **KERT Water Supply Delivery Services**. Works on phones and computers.

## How it works
1. **Every delivery:** tap **＋ Add delivery** and take a photo of the signed DR / invoice. The app reads the photo on the phone and fills in the **client, amount, DR No. and date** it finds (filled boxes turn yellow). Check them, fix anything wrong, then tap Save.
   Photo reading is free and happens on the phone, even offline. Printed text (like the DR number) reads well. For a handwritten "Delivered to" name, the app compares the handwriting with your client list and fills the client only when it is confident. A handwritten date is filled in only when the phone reads the same date at least twice. Otherwise the date box is left empty and red, so a wrong date never goes in quietly. Anything else it can't read clearly is left for you to type.
2. **End of the month:** go to **Invoices**, choose the month, then tap **Download PDF** (or **Share** to send it through Viber, Messenger or email).
   The PDF has the invoice first, then the receipt photos.
   The file is named `Client Name - Month Year.pdf`, for example `Maharlika Hotel - November 2026.pdf`.
3. Mark each invoice **Unpaid / Sent / Paid** to keep track.

## Important
- Data and photos are saved **only in the browser of the device you use**. Record deliveries and make invoices on the same phone.
- Use **Settings → Export backup** often. Use **Import backup** to move your data to another device.
- On a phone, open the site and choose **Add to Home Screen** so it works like an app.

## Publish on GitHub Pages
Push this folder to a GitHub repo, then go to **Settings → Pages → Deploy from branch → main / root**.
You don't need a build step or a server.

## Run it on a computer
`python3 serve.py`, then open http://localhost:3011
