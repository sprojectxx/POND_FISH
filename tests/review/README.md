# Website sales review (Windows)

## Extended preview: four more features
Run `python -B tests/review/preview.py --port 3350` and open **http://127.0.0.1:3350/**. This is separate from the earlier 3349 preview. Use the links on its home page; no login, real customer records or payments. To stop **only 3350**, run `python tests/review/preview.py --stop --port 3350`.

1. **Order again:** use [Sample booking history](http://127.0.0.1:3350/start-sample?open=bookings). The older sample order has Rohu at ₹150/kg. Order again uses ₹180/kg and skips the unavailable Pomfret. Choose **View and edit cart** to change the weight. No order is placed.
2. **Stock alerts:** visit [Sample profile](http://127.0.0.1:3350/start-sample?open=profile). Opt in, refresh, then opt out. Only a sample preference is saved; no notifications are sent.
3. **Spend benefits:** open [Sample checkout](http://127.0.0.1:3350/start-sample), then add 1 kg Catla. ₹180 + ₹220 meets the sample ₹350 minimum. The larger ₹60 spend discount replaces the ₹22 add-on discount, rather than stacking. Edit the rule in Sales Controls.
4. **Capacity:** tomorrow at 09:00 has one sample place. Select it and confirm a demo booking. Opening the [second sample checkout](http://127.0.0.1:3350/start-sample?as=second) shows standard pickup only. If the second account had already reviewed the same window in a separate private window, its stale confirmation is rejected. Raise the window capacity in Sales Controls to test again.

The sample server alone tracks these orders, simulated availability, capacity and consent in memory, with no stock/order/payment writes to PondFish. Restarting this preview resets them. Actual price, cap and UI helpers are shared with the repository; these screens do not certify production integrations.

## Original three-feature preview
From the PondFish repository:
```powershell
python tests/review/preview.py
```
Open **http://127.0.0.1:3349/** on this computer. Start at **Open checkout with sample basket**, or **Open Sales Controls**. No account, OTP or keys are needed. Stop the preview with **Ctrl+C** in its terminal, or run `python tests/review/preview.py --stop` from the same Windows account. The stop command targets only this preview.

**Quick check:** Save a 15% extra-fish discount and a reason in Sales Controls. Return to the preview home, open checkout and choose the 1 kg Catla add-on. The extra-fish discount is ₹33 on ₹220. Cutting and labour start at FREE; tomorrow's 09:00 sample pickup window is available.

This is a synthetic review of the actual checkout and Sales Controls components using the application's pricing rules. The API, orders, inventory, account and admin session are simulated; demo payment due is always ₹0. There is no database, OTP, gateway, message delivery, live authentication or real customer data. The top links and visible banner belong to the preview. Navigation to other product pages is not part of the preview. Restart to reset admin settings and sample orders. The sample basket and demo session are written only to browser storage on this port; a private browsing window keeps them separate.

Requires installed project dependencies plus Python and Node. Optional automated single-flow check (`--smoke`) also needs Python Playwright and Edge installed. The launcher binds loopback only, copies only listed UI code into a new temporary folder, blocks outbound requests, and never reads project environment files.
