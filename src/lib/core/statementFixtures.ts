/** Small statements in the layouts Indian banks and UPI apps export. Used by tests and the sample download. */

export const HDFC_CSV = `Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/03/25,UPI-SWIGGY-swiggy@icici-4012,0000401,01/03/25,450.00,,99550.00
02/03/25,SALARY ACME LTD,0000402,02/03/25,,50000.00,149550.00
03/03/25,UPI-BESCOM ELECTRICITY-bescom@sbi-77,0000403,03/03/25,"1,200.00",,148350.00
04/03/25,UPI-RAHUL SHARMA-rahul@okhdfc-12,0000404,04/03/25,2500.00,,145850.00
05/03/25,UPI-BLINKIT-blinkit@yesb-99,0000405,05/03/25,684.50,,145165.50
`;

export const ICICI_CSV = `Account Number,1234XXXX
Statement period,01-Mar-2025 to 31-Mar-2025

S No.,Value Date,Transaction Date,Cheque Number,Transaction Remarks,Withdrawal Amount (INR),Deposit Amount (INR),Balance (INR)
1,01/03/2025,01/03/2025,,UPI/ZOMATO/zomato@hdfc/Dinner,320.00,0.00,10680.00
2,02/03/2025,02/03/2025,,Cashback,0.00,20.00,10700.00
`;

export const SBI_CSV = `Txn Date,Value Date,Description,Ref No./Cheque No.,Debit,Credit,Balance
01 Mar 2025,01 Mar 2025,UPI/DR/4411/AIRTEL RECHARGE,,"799.00",,"20,201.00"
02 Mar 2025,02 Mar 2025,UPI/CR/4412/FRIEND,,,500.00,"20,701.00"
`;

/** Newest first, as some banks export. */
export const NEWEST_FIRST_CSV = `Date,Narration,Debit,Credit,Balance
03/03/2025,UPI-Uber ride,200.00,,800.00
02/03/2025,Top up,,500.00,1000.00
01/03/2025,UPI-Swiggy,0.00,0.00,500.00
01/03/2025,UPI-Zepto,100.00,,500.00
`;

export const UPI_APP_CSV = `Date,Time,Transaction Details,Type,Amount,Status
2025-03-01,10:15,Paid to Zepto,DEBIT,"1,050.00",SUCCESS
2025-03-02,11:00,Received from Riya,CREDIT,500.00,SUCCESS
2025-03-03,12:00,Paid to Jio Recharge,DEBIT,299.00,FAILED
2025-03-04,13:30,Paid to Netflix,DEBIT,199.00,SUCCESS
`;

export const BAD_BALANCE_CSV = `Date,Narration,Debit,Credit,Balance
01/03/2025,UPI-Swiggy,100.00,,900.00
02/03/2025,UPI-Zepto,100.00,,100.00
`;

export const SAMPLE_CSV = `Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/03/2025,UPI-SWIGGY-swiggy@icici,450.00,,99550.00
02/03/2025,SALARY,,50000.00,149550.00
03/03/2025,UPI-BESCOM ELECTRICITY,1200.00,,148350.00
04/03/2025,UPI-BLINKIT-blinkit@yesb,684.50,,147665.50
`;
