"""Builds synthetic court filings for the PDF import regression tests.

The corpus covers captions, electronic stamps, signatures, certificates,
numbering, headings, block quotes and page furniture. All parties are fictional.

    python3 scripts/fixtures/make-filings.py

writes scripts/fixtures/filings/*.pdf (committed, so tests need no Python).
"""
from pathlib import Path

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parent / "filings"
WIDTH, HEIGHT = letter
LEFT, RIGHT = 72, WIDTH - 72
SINGLE, DOUBLE = 13.8, 24
BRACE_X = 300


class Page:
    def __init__(self, c, top=720):
        self.c = c
        self.y = top

    def font(self, bold=False, size=12, italic=False):
        name = "Times-BoldItalic" if bold and italic else "Times-Bold" if bold else "Times-Italic" if italic else "Times-Roman"
        self.c.setFont(name, size)

    def left(self, text, x=LEFT, step=SINGLE, **font):
        self.font(**font)
        self.c.drawString(x, self.y, text)
        self.y -= step

    def center(self, text, step=SINGLE, **font):
        self.font(**font)
        self.c.drawCentredString(WIDTH / 2, self.y, text)
        self.y -= step

    def pair(self, left_text, right_text, right_x=324, step=SINGLE, x=LEFT):
        self.font()
        if left_text:
            self.c.drawString(x, self.y, left_text)
        if right_text:
            self.c.drawString(right_x, self.y, right_text)
        self.y -= step

    def caption(self, rows, right_x=BRACE_X + 18):
        self.font()
        for left_text, right_text in rows:
            if left_text:
                self.c.drawString(LEFT, self.y, left_text)
            self.c.drawString(BRACE_X, self.y, ")")
            if right_text:
                self.c.drawString(right_x, self.y, right_text)
            self.y -= SINGLE

    def paragraph(self, lines, step=DOUBLE, indent=36, x=LEFT, right=RIGHT, last_gap=None):
        """Draws pre-wrapped lines; every line but the last is justified."""
        self.font()
        for index, text in enumerate(lines):
            start = x + (indent if index == 0 else 0)
            last = index == len(lines) - 1
            if last:
                self.c.drawString(start, self.y, text)
            else:
                words = text.split(" ")
                width = sum(self.c.stringWidth(word, "Times-Roman", 12) for word in words)
                space = (right - start - width) / max(len(words) - 1, 1)
                cursor = start
                for word in words:
                    self.c.drawString(cursor, self.y, word)
                    cursor += self.c.stringWidth(word, "Times-Roman", 12) + space
            self.y -= step if not last or last_gap is None else last_gap

    def gap(self, amount):
        self.y -= amount

    def footer(self, number, title=None):
        self.c.setFont("Times-Roman", 12)
        self.c.drawCentredString(WIDTH / 2, 40, str(number))
        if title:
            self.c.setLineWidth(0.5)
            self.c.line(LEFT, 62, RIGHT, 62)
            self.c.setFont("Times-Roman", 9)
            self.c.drawString(LEFT, 52, title)


def letterhead_motion():
    c = canvas.Canvas(str(OUT / "letterhead-motion.pdf"), pagesize=letter, invariant=1)
    footer_title = "PL.'S MOT. FOR PRELIM. INJ. - CASE NO. 3:26-cv-01234-ABC"
    p = Page(c, top=740)
    for text in [
        "JANE Q. ADVOCATE (SBN 123456)",
        "jadvocate@example.invalid",
        "EXAMPLE LAW GROUP LLP",
        "100 Market Street, Suite 500",
        "San Francisco, California 94105",
        "Telephone: (415) 555-0100",
    ]:
        p.left(text)
    p.gap(SINGLE)
    p.left("Attorneys for Plaintiff")
    p.left("RIVERA HOLDINGS, INC.")
    p.gap(SINGLE * 2)
    p.center("UNITED STATES DISTRICT COURT")
    p.center("NORTHERN DISTRICT OF CALIFORNIA")
    p.gap(SINGLE)
    p.caption([
        ("RIVERA HOLDINGS, INC., a California", "Case No. 3:26-cv-01234-ABC"),
        ("corporation,", ""),
        ("", "PLAINTIFF'S NOTICE OF MOTION AND"),
        ("Plaintiff,", "MOTION FOR PRELIMINARY"),
        ("", "INJUNCTION"),
        ("v.", ""),
        ("", "Date: March 5, 2027"),
        ("NORTHSTAR LOGISTICS LLC, a Delaware", "Time: 10:00 a.m."),
        ("limited liability company,", "Judge: Hon. Alex B. Carter"),
        ("", ""),
        ("Defendant.", ""),
    ])
    c.setLineWidth(0.75)
    c.line(LEFT, p.y + 6, BRACE_X, p.y + 6)
    p.gap(SINGLE)
    p.left("TO ALL PARTIES AND THEIR ATTORNEYS OF RECORD:")
    p.gap(10)
    p.paragraph([
        "PLEASE TAKE NOTICE that on March 5, 2027, at 10:00 a.m., Plaintiff Rivera Holdings, Inc.",
        "will and hereby does move for a preliminary injunction restraining Defendant from using",
        "the confidential routing data described in the accompanying declaration.",
    ])
    p.gap(6)
    p.left("I.      INTRODUCTION", bold=True, step=DOUBLE)
    p.paragraph([
        "Defendant took Plaintiff's routing data on its way out the door and has used it to solicit",
        "Plaintiff's customers ever since. Each week of delay costs Plaintiff accounts it cannot",
        "recover, and the balance of hardships tips sharply in its favor.",
    ])
    p.footer(1, footer_title)
    c.showPage()

    p = Page(c, top=720)
    p.left("II.     ARGUMENT", bold=True, step=DOUBLE)
    p.paragraph([
        "A party seeking a preliminary injunction must show a likelihood of success on the merits,",
        "irreparable harm, a favorable balance of equities, and that relief serves the public",
        "interest. As the Supreme Court has explained:",
    ])
    p.gap(-6)
    p.paragraph([
        "A plaintiff seeking a preliminary injunction must establish that he is likely to",
        "succeed on the merits, that he is likely to suffer irreparable harm in the absence",
        "of preliminary relief, and that an injunction is in the public interest.",
    ], step=SINGLE, indent=0, x=108, right=504, last_gap=DOUBLE)
    p.paragraph([
        "Each factor favors Plaintiff here, and the motion should be granted for the reasons that",
        "follow and those stated in the supporting declaration filed with this motion.",
    ])
    p.gap(SINGLE)
    p.pair("Dated: February 1, 2027", "Respectfully submitted,")
    p.gap(SINGLE)
    p.pair("", "EXAMPLE LAW GROUP LLP")
    p.gap(SINGLE)
    p.pair("", "By: /s/ Jane Q. Advocate")
    p.pair("", "Jane Q. Advocate", right_x=346)
    p.pair("", "Attorneys for Plaintiff", right_x=346)
    p.pair("", "RIVERA HOLDINGS, INC.", right_x=346)
    p.footer(2, footer_title)
    c.showPage()

    p = Page(c, top=720)
    p.center("CERTIFICATE OF SERVICE", bold=True, step=DOUBLE)
    p.paragraph([
        "I hereby certify that on February 1, 2027, I electronically filed the foregoing with the Clerk",
        "of the Court using the CM/ECF system, which will send notification of such filing to all",
        "counsel of record.",
    ])
    p.gap(SINGLE)
    p.pair("", "/s/ Jane Q. Advocate")
    p.pair("", "Jane Q. Advocate")
    p.footer(3, footer_title)
    c.showPage()
    c.save()


def stamped_opposition():
    c = canvas.Canvas(str(OUT / "stamped-opposition.pdf"), pagesize=letter, invariant=1)
    # A clerk's FILED stamp in the first page's top-right corner.
    c.setLineWidth(1)
    c.rect(420, 700, 140, 62)
    c.setFont("Helvetica-Bold", 14)
    c.drawCentredString(490, 742, "FILED")
    c.setFont("Helvetica", 8)
    c.drawCentredString(490, 728, "CLERK, U.S. DISTRICT COURT")
    c.setFont("Helvetica", 10)
    c.drawCentredString(490, 712, "JAN 12 2027")
    p = Page(c, top=690)
    p.center("IN THE UNITED STATES DISTRICT COURT")
    p.center("FOR THE DISTRICT OF COLORADO")
    p.gap(SINGLE)
    p.left("Civil Action No. 1:26-cv-04567-DEF")
    p.gap(SINGLE)
    p.left("MARGARET T. OKAFOR,")
    p.gap(SINGLE)
    p.left("Plaintiff,", x=108)
    p.gap(SINGLE)
    p.left("v.")
    p.gap(SINGLE)
    p.left("CITY OF ELMWOOD, and")
    p.left("OFFICER DANIEL REYES, in his individual capacity,")
    p.gap(SINGLE)
    p.left("Defendants.", x=108)
    c.setLineWidth(0.75)
    c.line(LEFT, p.y + 4, RIGHT, p.y + 4)
    p.gap(SINGLE)
    p.center("PLAINTIFF'S RESPONSE IN OPPOSITION TO", bold=True)
    p.center("DEFENDANTS' MOTION TO DISMISS", bold=True, step=DOUBLE)
    p.paragraph([
        "Plaintiff Margaret T. Okafor, through counsel, responds in opposition to Defendants'",
        "Motion to Dismiss (ECF No. 14). The complaint pleads facts that, taken as true, state",
        "a plausible claim for relief, and the motion should be denied.",
    ])
    p.paragraph([
        "Defendants' qualified immunity argument fails at this stage because the right at issue",
        "was clearly established long before the events alleged in the complaint.",
    ])
    p.footer(1)
    c.showPage()

    p = Page(c, top=720)
    p.pair("", "Respectfully submitted,")
    p.gap(SINGLE)
    p.pair("", "s/ Thomas R. Whitfield")
    p.pair("", "Thomas R. Whitfield")
    p.pair("", "WHITFIELD & ASSOCIATES, P.C.")
    p.pair("", "1600 Broadway, Suite 2200")
    p.pair("", "Denver, Colorado 80202")
    p.pair("", "(303) 555-0142")
    p.pair("", "trw@whitfieldlaw.example")
    p.pair("", "Counsel for Plaintiff")
    p.gap(DOUBLE)
    p.center("CERTIFICATE OF SERVICE", bold=True, step=DOUBLE)
    p.paragraph([
        "I certify that on January 12, 2027, I filed the foregoing using the CM/ECF system,",
        "which will send notice to all counsel of record.",
    ])
    p.gap(SINGLE)
    p.pair("", "s/ Thomas R. Whitfield")
    p.footer(2)
    c.showPage()
    c.save()


def stipulation_with_order():
    c = canvas.Canvas(str(OUT / "stipulation-order.pdf"), pagesize=letter, invariant=1)
    p = Page(c, top=720)
    p.center("UNITED STATES DISTRICT COURT")
    p.center("EASTERN DISTRICT OF VIRGINIA")
    p.center("Alexandria Division")
    p.gap(SINGLE)
    p.caption([
        ("HARBOR POINT TRUST,", ""),
        ("", ""),
        ("Plaintiff,", ""),
        ("", "Case No. 1:26-cv-00890"),
        ("v.", ""),
        ("", ""),
        ("BLUE RIDGE INSURANCE CO.,", ""),
        ("", ""),
        ("Defendant.", ""),
    ], right_x=330)
    p.gap(SINGLE)
    p.center("JOINT STIPULATION TO EXTEND TIME TO RESPOND", bold=True)
    p.center("TO THE AMENDED COMPLAINT", bold=True, step=DOUBLE)
    p.paragraph([
        "Plaintiff Harbor Point Trust and Defendant Blue Ridge Insurance Co. stipulate as follows:",
    ], indent=36)
    p.paragraph([
        "1.   Plaintiff filed its Amended Complaint on December 1, 2026.",
    ], indent=36)
    p.paragraph([
        "2.   The parties agree that Defendant shall answer or otherwise respond to the Amended",
        "Complaint on or before February 15, 2027.",
    ], indent=36)
    p.left("IT IS SO STIPULATED.", x=108, step=DOUBLE)
    p.pair("Dated: January 20, 2027", "COASTAL LITIGATION LLP")
    p.gap(SINGLE)
    p.pair("", "By: /s/ Priya N. Raman")
    p.pair("", "Priya N. Raman (VSB No. 77001)")
    p.pair("", "Attorneys for Plaintiff")
    p.footer(1)
    c.showPage()

    p = Page(c, top=720)
    p.pair("Dated: January 20, 2027", "MERIDIAN DEFENSE GROUP")
    p.gap(SINGLE)
    p.pair("", "By: /s/ Owen L. Castellanos")
    p.pair("", "Owen L. Castellanos (VSB No. 81234)")
    p.pair("", "Attorneys for Defendant")
    p.gap(DOUBLE)
    p.center("[PROPOSED] ORDER", bold=True, step=DOUBLE)
    p.paragraph(["Pursuant to the parties' stipulation, IT IS SO ORDERED."], indent=36)
    p.gap(SINGLE)
    p.pair("Dated: ____________________", "______________________________")
    p.pair("", "Hon. Lucia M. Ferrante")
    p.pair("", "United States District Judge")
    p.footer(2)
    c.showPage()
    c.save()


def memorandum_sections():
    """A memorandum with a part heading, Roman numerals, lettered
    subsections and numbered points: the nesting sections must reproduce."""
    c = canvas.Canvas(str(OUT / "memorandum-sections.pdf"), pagesize=letter, invariant=1)
    p = Page(c, top=720)
    p.center("UNITED STATES DISTRICT COURT")
    p.center("DISTRICT OF OREGON")
    p.gap(SINGLE)
    p.caption([
        ("LUMEN ORCHARDS LLC,", "Case No. 3:26-cv-00777-SB"),
        ("", ""),
        ("Plaintiff,", "MEMORANDUM IN SUPPORT OF"),
        ("", "MOTION FOR SUMMARY JUDGMENT"),
        ("v.", ""),
        ("", ""),
        ("CASCADE COLD STORAGE, INC.,", ""),
        ("", ""),
        ("Defendant.", ""),
    ])
    p.gap(SINGLE)
    p.center("MEMORANDUM OF POINTS AND AUTHORITIES", bold=True, step=DOUBLE)
    p.left("I.      INTRODUCTION", bold=True, step=DOUBLE)
    p.paragraph([
        "Defendant stored Plaintiff's harvest at the wrong temperature for eleven days and the",
        "fruit spoiled. The contract allocates that risk to Defendant, and no fact is in dispute.",
        "Defendant's own temperature logs, produced in discovery, show the breach, and its",
        "corporate witness admitted that no one checked the cold room during the holiday week.",
        "The only question left is one of law, and the contract answers it.",
    ])
    p.left("II.     STATEMENT OF FACTS", bold=True, step=DOUBLE)
    p.paragraph([
        "The parties signed a storage agreement on June 1, 2026. Section 4 required storage at",
        "or below 34 degrees Fahrenheit for the full term of the agreement.",
    ])
    p.left("III.    ARGUMENT", bold=True, step=DOUBLE)
    p.left("A.      Plaintiff Is Entitled to Judgment on the Contract Claim", x=108, bold=True, step=DOUBLE)
    p.left("1.      The Agreement Is Unambiguous", x=144, bold=True, step=DOUBLE)
    p.paragraph([
        "Section 4 states a single temperature limit and no exception, so its meaning is a",
        "question of law the Court can decide now. Defendant reads an implied allowance for",
        "equipment failure into the clause, but the agreement assigns maintenance of the cold",
        "room to Defendant alone and lists no excused events.",
    ])
    p.footer(1)
    c.showPage()

    p = Page(c, top=720)
    p.left("2.      Defendant Breached the Agreement", x=144, bold=True, step=DOUBLE)
    p.paragraph([
        "Defendant's own logs record storage above 40 degrees for eleven consecutive days.",
    ])
    p.left("B.      Defendant's Affirmative Defenses Fail", x=108, bold=True, step=DOUBLE)
    p.paragraph([
        "The limitation clause does not apply to spoilage caused by Defendant's own breach.",
    ])
    p.left("IV.     CONCLUSION", bold=True, step=DOUBLE)
    p.paragraph([
        "The Court should grant summary judgment for Plaintiff on its contract claim.",
    ])
    p.gap(SINGLE)
    p.pair("Dated: March 2, 2027", "Respectfully submitted,")
    p.gap(SINGLE)
    p.pair("", "/s/ Elena V. Marsh")
    p.pair("", "Elena V. Marsh, OSB No. 104455")
    p.pair("", "Attorney for Plaintiff")
    p.footer(2)
    c.showPage()
    c.save()


def service_motion():
    c = canvas.Canvas(str(OUT / "service-motion.pdf"), pagesize=letter, invariant=1)
    c.setTitle("Synthetic service motion")
    for number in (1, 2):
        p = Page(c, top=756)
        p.center(f"Case 1:26-cv-00042-TST    Document 20    Filed 02/24/26    Page {number} of 2", size=10)
        p.y = 710
        if number == 1:
            p.center("UNITED STATES DISTRICT COURT", step=12.9)
            p.center("DISTRICT OF MASSACHUSETTS", step=25.8)
            for row, text in enumerate([
                "AVERY SAMPLE, on behalf of", "minor X.Y.,", "", "Plaintiff,", "", "v.", "",
                "UNITED STATES DEPARTMENT OF", "EDUCATION AND EXAMPLE STATE", "BOARD OF EDUCATION", "",
                "Defendants.", "",
            ]):
                c.drawString(288, p.y, ")")
                if row == 5:
                    c.drawString(324, p.y, "Civil Action No. 26-00042-TST")
                p.left(text, x=144 if row in (3, 11) else 108 if row == 5 else LEFT, step=12.9)
            c.line(LEFT, p.y, 288, p.y)
            p.gap(25.8)
            for title in ["UNITED STATES’S CROSS-MOTION TO DISMISS, OR,",
                          "IN THE ALTERNATIVE, TO REQUIRE THE PLAINTIFF",
                          "TO EFFECT PROPER SERVICE ON THE FEDERAL DEFENDANT"]:
                p.center(title, bold=True, step=12.9)
            p.gap(13)
            p.paragraph([
                "The United States of America moves for dismissal of the sample complaint. The clerk",
                "received the initial documents on Monday. The return of service records delivery to a",
                "building that has been vacant since the previous spring. The attached declaration describes",
                "the changes to the department's mailing address and gives the address for new filings.",
                "Counsel has invited the parties to agree on a new deadline. In support of this Cross-",
                "Motion to Dismiss, the department relies on the declaration and the notice filed with this",
                "motion. Alternatively, the department requests an order directing the Plaintiff to Effect",
                "Proper Service by delivering the required papers to the Federal Defendant.",
            ], step=25.8)
        else:
            p.gap(13)
            p.left("Respectfully submitted,", x=324, step=26)
            p.left("MORGAN Q. EXAMPLE", x=324, step=12.9)
            p.left("United States Attorney", x=324, step=26)
            p.pair("By:", "/s/ Jordan R. Sample", x=288, step=12.9)
            for line in ["JORDAN R. SAMPLE", "Assistant U.S. Attorney", "Example Federal Courthouse",
                         "100 Example Way, Suite 100", "Example, MA 00000"]:
                p.left(line, x=324, step=12.9)
            p.pair("Dated: February 24, 2026", "(617) 555-0102")
            for title, lines in [
                ("CERTIFICATION UNDER L.R. 7.1", [
                    "I certify that the parties discussed the disputed delivery on February 20, 2026, and",
                    "agreed to exchange copies of the returns. They could not agree on a new deadline.",
                ]),
                ("CERTIFICATE OF SERVICE", [
                    "I certify that the filing system sent a copy of this motion and the declaration to all",
                    "registered counsel on February 24, 2026. Copies were also mailed to the parties.",
                ]),
            ]:
                p.gap(18)
                p.center(title, bold=True, step=26)
                p.paragraph(lines, step=12.9)
                p.gap(14)
                for line in ["/s/ Jordan R. Sample", "JORDAN R. SAMPLE", "Assistant U.S. Attorney"]:
                    p.left(line, x=324, step=12.9)
            p.footer(2)
        c.showPage()
    c.save()


def corporate_disclosure():
    c = canvas.Canvas(str(OUT / "corporate-disclosure.pdf"), pagesize=letter, invariant=1)
    c.setTitle("Synthetic corporate disclosure")
    for number in (1, 2):
        p = Page(c, top=764)
        p.center(f"Case 9:26-cv-00071-TST   Document 4   Entered on FLSD Docket 03/04/2026   Page {number} of 2", size=10)
        if number == 1:
            p.y = 709
            p.center("UNITED STATES DISTRICT COURT")
            p.center("SOUTHERN DISTRICT OF FLORIDA", step=27.6)
            p.center("Case No. 9:26-cv-00071-TST", step=27.6)
            p.caption([(line, "") for line in [
                "ALEX DEMO, SAMPLE CAPITAL", "PARTNERS, INC., and EXAMPLE", "TRADING GROUP, LLC", "",
                "Plaintiffs,", "", "vs.", "", "SAMPLE RECORDS, LLC,", "EXAMPLE DATA RESEARCH,",
                "LLC, RILEY SAMPLE, TAYLOR", "TESTER, CAMERON EXAMPLE,", "and JAMIE DOE,", "", "Defendants.", "",
            ]])
            c.line(LEFT, p.y, 288, p.y)
            p.gap(27.6)
            p.center("CORPORATE DISCLOSURE STATEMENT", bold=True)
            p.center("OF DEFENDANT SAMPLE RECORDS, LLC", bold=True, step=27.6)
            # Separate text objects exercise PDF.js item boundaries within a word.
            p.font()
            first = "Pursuant to Federa"
            c.drawString(108, p.y, first)
            p.left("l Rule of Civil Procedure 7.1, Defendant, Sample Records, LLC,", x=108 + c.stringWidth(first, "Times-Roman", 12), step=27.6)
            p.left("states that it has no parent corporation and no publicly held owner.", step=27.6)
            for line in ["Avery Q. Demo & R. Casey Example", "Fla. Bar Nos. 0000001 & 0000002",
                         "counsel@example.invalid", "Avery Q. Demo, P.A.", "Attorneys for Defendant",
                         "Example Law Plaza", "100 Sample Avenue, Suite 100", "Example, Florida 00000",
                         "Tel: (305) 555-0105", "By: s/ R. Casey Example"]:
                p.left(line, x=324)
            p.left("R. Casey Example", x=378)
        else:
            p.left("Case No. 9:26-cv-00071-TST", x=388)
            p.y = 690
            p.center("CERTIFICATE OF SERVICE", bold=True, step=27.6)
            p.paragraph(["I certify that I filed the disclosure through the court's electronic filing system on",
                         "March 4, 2026, and served all counsel of record."], step=27.6)
            p.left("s/ R. Casey Example", x=375)
            p.left("R. Casey Example", x=378)
            p.footer(2)
        c.showPage()
    c.save()


def diagnostic_pages():
    """Exercise fully readable, image-only and partially unreadable imports."""
    from PIL import Image, ImageDraw
    from reportlab.lib.utils import ImageReader

    image = Image.new("RGB", (1224, 1584), "white")
    draw = ImageDraw.Draw(image)
    draw.text((144, 170), "Scanned exhibit: sample delivery record", fill="black", font_size=28)
    draw.rectangle((144, 240, 1060, 430), outline="black", width=3)
    draw.text((164, 280), "Received at the sample registry on March 4.", fill="black", font_size=24)
    for kind in ("digital", "scan", "hybrid"):
        c = canvas.Canvas(str(OUT / f"diagnostic-{kind}.pdf"), pagesize=letter, invariant=1)
        c.setTitle(f"Synthetic {kind} import")
        if kind != "scan":
            p = Page(c)
            p.center("UNITED STATES DISTRICT COURT", bold=True)
            p.center("DISTRICT OF EXAMPLE", step=28)
            p.caption([("ALEX EXAMPLE", "Case No. 26-0001"), ("Plaintiff,", "MOTION FOR REVIEW"),
                       ("v.", "AND RELIEF"), ("SAMPLE RECORDS LLC", ""), ("Defendant.", "")])
            p.gap(28)
            p.left("The plaintiff requests review of the delivery record attached to this motion.")
            p.left("The exhibit is a scanned copy of the receipt.", bold=True)
            c.showPage()
        if kind != "digital":
            c.drawImage(ImageReader(image), 0, 0, width=WIDTH, height=HEIGHT)
            c.showPage()
        if kind == "hybrid":
            c.showPage()  # A blank final page must also be accounted for.
        c.save()


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    diagnostic_pages()
    service_motion()
    corporate_disclosure()
    letterhead_motion()
    stamped_opposition()
    stipulation_with_order()
    memorandum_sections()
    print("Wrote", ", ".join(sorted(path.name for path in OUT.glob("*.pdf"))))
