
       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYROLL-CALC.

       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT EMPLOYEE-FILE ASSIGN TO "EMPLOYEE.DAT"
               ORGANIZATION IS SEQUENTIAL
               FILE STATUS IS WS-EMP-STATUS.
           SELECT PAYROLL-REPORT ASSIGN TO "PAYROLL.OUT"
               ORGANIZATION IS LINE SEQUENTIAL
               FILE STATUS IS WS-RPT-STATUS.

       DATA DIVISION.
       FILE SECTION.

       FD  EMPLOYEE-FILE
           RECORD CONTAINS 41 CHARACTERS.
       01  EMPLOYEE-RECORD.
           COPY "PAYROLL.cpy".

       FD  PAYROLL-REPORT
           RECORD CONTAINS 80 CHARACTERS.
       01  REPORT-RECORD PIC X(80).

       WORKING-STORAGE SECTION.
       01  WS-STATUS-FLAGS.
           05 WS-EMP-STATUS PIC XX VALUE SPACES.
           05 WS-RPT-STATUS PIC XX VALUE SPACES.
           05 WS-EOF PIC X VALUE "N".
           05 WS-COUNT PIC 9(5) VALUE ZERO.

       01  WS-CALCULATION.
           05 WS-GROSS PIC 9(7)V99 VALUE ZERO.
           05 WS-TAX PIC 9(7)V99 VALUE ZERO.
           05 WS-NET PIC 9(7)V99 VALUE ZERO.

       01  WS-RATES.
           05 WS-TAX-RATE PIC 9V99 VALUE 0.05.

       01  WS-EDITED-VALUES.
           05 WS-GROSS-OUT PIC ZZZZZZ9.99.
           05 WS-TAX-OUT PIC ZZZZZZ9.99.
           05 WS-NET-OUT PIC ZZZZZZ9.99.

       01  WS-REPORT-LINE PIC X(80).

       PROCEDURE DIVISION.
       0000-MAIN.
           OPEN INPUT EMPLOYEE-FILE
           IF WS-EMP-STATUS NOT = "00"
               DISPLAY "ERROR OPENING EMPLOYEE.DAT: "
                   WS-EMP-STATUS
               GOBACK
           END-IF

           OPEN OUTPUT PAYROLL-REPORT
           IF WS-RPT-STATUS NOT = "00"
               DISPLAY "ERROR OPENING PAYROLL.OUT: "
                   WS-RPT-STATUS
               CLOSE EMPLOYEE-FILE
               GOBACK
           END-IF

           PERFORM UNTIL WS-EOF = "Y"
               READ EMPLOYEE-FILE
                   AT END
                       MOVE "Y" TO WS-EOF
                   NOT AT END
                       PERFORM 2000-CALCULATE
                       PERFORM 3000-WRITE-RECORD
                       ADD 1 TO WS-COUNT
               END-READ
           END-PERFORM

           CLOSE EMPLOYEE-FILE
           CLOSE PAYROLL-REPORT

           DISPLAY "RECORDS PROCESSED=" WS-COUNT
           DISPLAY "PAYROLL REPORT CREATED: PAYROLL.OUT"
           GOBACK.

       2000-CALCULATE.
           IF EMP-STATUS = "T"
               MOVE ZERO TO WS-GROSS
                            WS-TAX
                            WS-NET
           ELSE
               COMPUTE WS-GROSS ROUNDED =
                   EMP-HOURS * EMP-RATE
               COMPUTE WS-TAX ROUNDED =
                   WS-GROSS * WS-TAX-RATE
               COMPUTE WS-NET ROUNDED =
                   WS-GROSS - WS-TAX
           END-IF.

       3000-WRITE-RECORD.
           MOVE WS-GROSS TO WS-GROSS-OUT
           MOVE WS-TAX TO WS-TAX-OUT
           MOVE WS-NET TO WS-NET-OUT

           MOVE SPACES TO WS-REPORT-LINE

           STRING EMP-ID
                  " "
                  EMP-NAME
                  WS-GROSS-OUT
                  WS-TAX-OUT
                  WS-NET-OUT
               INTO WS-REPORT-LINE
           END-STRING

           MOVE WS-REPORT-LINE TO REPORT-RECORD
           WRITE REPORT-RECORD

           DISPLAY EMP-ID
               " GROSS=" WS-GROSS-OUT
               " TAX=" WS-TAX-OUT
               " NET=" WS-NET-OUT.
