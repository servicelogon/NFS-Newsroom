---
title: "BYOD: Profile of a New Extortion Group"
description: What the trackers, vendors, and news outlets have established so far about BYOD, where they disagree, and what defenders can do.
showDeck: false
date: 2026-12-03
author: Nathan Hess
image: /assets/blog/byod-hero.jpg
imageAlt: Hooded figure at a laptop behind the BYOD: Profile of the New Extortion Group wordmark
tags:
  - Ransomware
  - Threat Intelligence
  - Healthcare
  - Blue Team
  - Security
draft: false
---

On December 1, a group calling itself BYOD put WVU Medicine on its leak site and said it had patient and employee records. This is close to home for me, so it grabbed my attention. Who is BYOD though? Let's see if we can build a profile on this group.

This post covers what the trackers, vendors, and news outlets have established so far, areas where they seem to disagree, and what you can do about groups like these. One ground rule: every victim claim below is the group's claim, it doesn't necessarily mean the victim was truly breached. Most of BYOD's claims are unconfirmed, the technical details seem to be limited, and the sources can't even agree on whether the group ever encrypts anything.

## Quick Summary

- BYOD showed up in late September 2026. Ransomware researcher Allan Liska told [The Record](https://therecord.media/vanderbilt-cyberattack-ransomware-alert) they didn't see the first victim until September 29.
- It claims a lot (full identity takeovers, millions of records). Victims have confirmed much less.
- The clearest real damage so far is the October 26 attack on the University of New Mexico Health Sciences Center, which diverted ambulances for about two hours.
- Per [TrendAI](https://www.trendaisecurity.com/en/resources-insights/trendai-security-blog/byod-ransomware-hospitals-universities), nobody has published a malware sample, an exploited vulnerability, or IOCs.
- Nobody has publicly identified who's behind it.

## Who Is BYOD?

TrendAI describes BYOD as a ransomware and data-extortion group first seen in September 2026. Yes, the name is the same as the IT term "bring your own device." No, nobody knows why. TrendAI says the group hasn't explained it and nothing ties it to that meaning. (It does make searching for it pretty miserable.)

The group runs a leak site where it lists victims and posts their data when they don't engage. According to TrendAI, the site frames all of this as "pentesting" meant to expose poor security, and victims are told to negotiate over the Session messenger. [WatchGuard's tracker](https://www.watchguard.com/wgrd-security-hub/ransomware-tracker/byod) classifies it as a "Data Broker" using direct and double extortion.

How the group is organized still hasn't been clearly answered either. [CyberXTron](https://cyberxtron.com/resources/blogs/unpacking-the-byod-ransomware-group-s-rapid-rise-8277) says it's unclear whether BYOD is a ransomware-as-a-service operation or a standalone crew, and as as we touched on above, are they even a ransomware group at all?

## How Big Is It?

Depends on which tracker you ask.

- [ransomware.live](https://www.ransomware.live/group/byod) shows 21 victims: 4 in education, 4 in technology, 3 in healthcare. Eight are in the US. It reports 922 GB of leaked data across 4 victims.
- [Brandefense ATLAS](https://atlas.brandefense.io/ransomware-intelligence/groups/byod) lists 19 confirmed leak-site victims as of December 4, with 57.9% in the US.
- [SOCRadar's RansomwareRadar](https://ransomware.socradar.io/groups/byod) lists 26.
- TrendAI counted at least nine organizations publicly claimed between October 5 and November 9.

Some of the spread comes from how each tracker handles repeat posts. SOCRadar has three separate rows for the same Texas agency ("Texas Health and Human Services," "Texas HHSC," and "HHSC Texas"), plus a "Decorolala - 500 Line Sample" row for a retailer. [Securlabs](https://securlabs.org/incident/rw_84684631ee2aa143) logs "WVU Medicine" and "WVU Medicine - Final Warning" as two separate listings. Sector labels don't line up either. Brandefense files the Texas health agency under healthcare, and SOCRadar files it under government. Practically speaking, treat any single number as approximate.

Brandefense's [threat actor page](https://atlas.brandefense.io/threat-actors-database/byod) also looks stale. It shows the group last seen November 4, while the group page on the same site shows the WVU Medicine post on December 2.

## Do They Even Encrypt Anything?

This is where sources seem to disagree the most.

_Note: Neither TrendAI or BreachNews have any sources listed. I'm not entirely sure where they received their information from._

CyberXTron, published October 31, says no confirmed case showed file encryption, and they treat BYOD as a data-theft and publication operation. [BreachNews](https://breachnews.com/threat-actors/byod/) says the same about the early cases and calls UNM on October 26 the first one involving encryption.

At UNM, (according to BreachNews and TrendAI), BYOD offered free decryption keys for hospital-side systems while saying it would keep the stolen data. TrendAI reads that offer as a sign the group encrypted systems there.

*When tracing this back, it looks like BleepingComputer provided a screenshot of where they provided the decryption keys to UNM. It seems that they may have actually encrypted something, but it not clear what systems or what impact it really had.*

![BYOD leak site showing UPDATE: UNM offering a free decryption key for hospital-sector devices alongside the University of New Mexico listing](/assets/blog/byod-site.webp)
*Source: BleepingComputer*

Vanderbilt is murkier. BYOD claimed it encrypted the university's databases. [BleepingComputer](https://www.bleepingcomputer.com/news/security/vanderbilt-university-hit-in-byod-ransomware-attack-data-theft-claimed/) received a photo of a ransom note named README_BYOD_31.txt on what appears to be a Vanderbilt computer, and confirmed the link in it goes to BYOD's leak site. [Gizmodo](https://gizmodo.com/attackers-claim-to-have-stolen-data-on-over-1-million-vanderbilt-students-and-staff-2000837388), citing the Nashville Scene, reported one person saying their files were rewritten into a ".byod" format. Vanderbilt itself hasn't confirmed BYOD's involvement or whether anything was encrypted.

**Takeaway**: Encryption has probably happened in at least some of these attacks, but the evidence is indirect, and the extortion tactics with stolen data seem to be their primary focus.

## Claims vs. Confirmations

| Victim                     | When Listed | What BYOD Claims                                                                                                                                                                                                                           | What the Victim Has Said                                                                                                                                                                                            |
| -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UNM Health Sciences Center | Oct 26      | About 36,000 machines, both Active Directory forests, the entire Entra tenant, two Oracle databases, and personal data on every student and employee ([Brandefense](https://atlas.brandefense.io/ransomware-intelligence/victims/unm-edu)) | Confirmed a cyberattack and an ambulance diversion. Says it affected some end-user devices and "did not penetrate core systems or servers" (BreachNews). Says it didn't pay (TrendAI). Possible encryption of data. |
| Michigan State University  | Nov 1       | Personal data on 1.03 million current and former students (BreachNews). TrendAI says 1.3 million.                                                                                                                                          | Detected what looked like a credential compromise in early October and forced password resets. Says it has no evidence its central Active Directory was compromised and hasn't confirmed data theft.                |
| Vanderbilt University      | Nov 9       | Encrypted databases, more than 1 million Social Security numbers, takeover of the domain controller                                                                                                                                        | Confirmed an active incident and told everyone to shut down devices. Hasn't confirmed BYOD, encryption, or data theft.                                                                                              |
| Texas HHSC                 | Nov 9       | Medicaid, SNAP, TANF, and banking data on 2 million Texans (BreachNews)                                                                                                                                                                    | Says the claims "remain unverified" and that it's working with Texas Cyber Command and federal partners.                                                                                                            |
| Trump Mobile               | Early Oct   | Data on 3,615 customers was published                                                                                                                                                                                                      | People in the data confirmed it was accurate (TrendAI). The company hasn't confirmed the breach (BreachNews).                                                                                                       |
| IHG Hotels & Resorts       | Nov 3       | Guest, loyalty, employee, and financial data                                                                                                                                                                                               | No public confirmation (BreachNews, TrendAI).                                                                                                                                                                       |
| Providence                 | Nov 10      | About 25 GB of personal data                                                                                                                                                                                                               | No public confirmation (BreachNews).                                                                                                                                                                                |
| WVU Medicine               | Dec 1 to 3  | See below                                                                                                                                                                                                                                  | WVU (as of today) has claimed that they see no evidence that their systems have been compromised.                                                                                                                   |

## Tactics, As Far As Anyone Knows

Nobody has published a full intrusion analysis, so this section is a sketch pieced together from victim statements and the group's own claims.

### Initial Access

Two routes are on record. Michigan State described a probable credential compromise. For Trump Mobile, a BYOD member claimed to have put a remote access trojan on the computer of an employee at a partner carrier. CyberXTron describes that same incident as an infostealer infection, so the sources don't even agree on the malware type. No exploited vulnerability has been reported in any case, and TrendAI notes that no CVE has been tied to a BYOD attack. BreachNews says researchers have linked infostealer-harvested logins to several of the claimed victim domains.

### Identity

The group's claims keep coming back to identity systems. At UNM it's both AD forests, Group Policy, and the Entra tenant. At Vanderbilt it's the domain controller. All of that is claimed, and UNM disputes the scope. TrendAI points out that Vanderbilt's warning about unexpected login approval requests fits with authentication abuse (not proven). If you're in the identity space, this is a group to watch for.

### Pressure

The group's strangest tactic so far has been playing audio on victim computers. At Vanderbilt, TrendAI reports that campus computers played a message saying "You have been compromised by BYOD." At UNM, BreachNews cites local reporting by KOB 4 of an automated voice on hospital workstations. How the audio gets delivered is still unknown. TrendAI lists it as an open question. This is definitely a new one. At least they're thinking outside of the box I guess?

### Tracker Mappings

Brandefense maps six ATT&CK techniques to BYOD, including Valid Accounts (T1078), Data Encrypted for Impact (T1486), Inhibit System Recovery (T1490), and Exfiltration Over Web Service (T1567). It also lists tools named "Byodmalware" and "Sessiontool." SOCRadar has a longer list that overlaps on a few of those and adds scripting (T1059), remote services (T1021), and boot or logon autostart (T1547), among others.

Take these with a grain of salt...

## What Defenders Can Take From This

The usual triggers for urgent action (a CVE, a patch, published IOCs) don't exist for BYOD. That's what makes this group a little more difficult to profile. At this point, the main recommendation is to secure your Identity infrastructure, adhere to best practices, and continue to improve your security programs per usual.

- Review privileged accounts in Active Directory and your cloud identity tenant. Remove stale admin rights and restrict where admins can sign in. TrendAI also says to protect the systems that sync on-prem and cloud identity as carefully as your domain controllers. (Entra Connect servers, we haven't seen those in the news in...a few days now?)

- Require phishing-resistant MFA for remote access, admins, and cloud identity, and turn on number matching or something equivalent to blunt MFA fatigue.

- Treat a confirmed credential compromise as a possible precursor (rotate your admin credentials).

- Hunt for behavior, since there aren't any real BYOD indicators to hunt for, behavior is as close as you can get to this group right now. TrendAI's list includes privileged group membership changes (Windows events 4728, 4732, 4756), new accounts (4720), directory object changes like GPO edits (5136), bursts of MFA prompts, unknown remote access tools on endpoints, large database exports, and audio or text-to-speech activity on a lot of machines at once (although that one would probably be reported fairly quick).

- For hospitals, keep downtime and diversion procedures that don't depend on the network.

- Have short, clear user instructions ready to go: what to shut down, what to watch for, and where to report it. TrendAI says UNM and Vanderbilt both relied on exactly that to contain the damage.

- Plan for data-only extortion and have your communications prepared ahead of time. CyberXTron notes the group has used dismissive public responses from victims as material to turn up the pressure.

## What We Still Don't Know

- Who is behind BYOD, how it's organized, and whether it uses affiliates.
- What its encryptor is, if there is one, and what it can encrypt.
- How it exfiltrates data and how the audio messages are delivered.
- How much of its claimed access is real. UNM, Michigan State, and Vanderbilt have each disputed or not confirmed parts of the claims, per TrendAI.
- Whether the WVU Medicine claim is true.
- Whether any government agency has published guidance specific to BYOD. BreachNews found no CISA or FBI advisory as of November 11, and I didn't find one in my own searches on December 4.

None of the defensive items above depend on BYOD publishing a sample or an IOC. Most of them are things you should be doing anyway. Don't wait for an indicators, they may never show.

## Sources

Trackers and vendor reports:

1. [TrendAI: BYOD Ransomware, An Identity-First Extortion Campaign Moving Into Hospitals and Universities](https://www.trendaisecurity.com/en/resources-insights/trendai-security-blog/byod-ransomware-hospitals-universities) (November 18, 2026)
2. [CyberXTron: Unpacking the BYOD Ransomware Group's Rapid Rise](https://cyberxtron.com/resources/blogs/unpacking-the-byod-ransomware-group-s-rapid-rise-8277) (October 31, 2026)
3. [Brandefense ATLAS: BYOD ransomware group page](https://atlas.brandefense.io/ransomware-intelligence/groups/byod)
4. [Brandefense ATLAS: BYOD threat actor page](https://atlas.brandefense.io/threat-actors-database/byod)
5. [Brandefense ATLAS: University of New Mexico claim by BYOD](https://atlas.brandefense.io/ransomware-intelligence/victims/unm-edu)
6. [ransomware.live: BYOD group page](https://www.ransomware.live/group/byod)
7. [WatchGuard Ransomware Tracker: BYOD](https://www.watchguard.com/wgrd-security-hub/ransomware-tracker/byod)
8. [SOCRadar RansomwareRadar: BYOD group profile](https://ransomware.socradar.io/groups/byod)
9. [Securlabs: Ransomware claim, WVU Medicine - Final Warning (Byod)](https://securlabs.org/incident/rw_84684631ee2aa143)

News coverage:

10. [BreachNews: BYOD Ransomware Group, Threat Actor Profile and Victims](https://breachnews.com/threat-actors/byod/) (November 11, 2026, updated November 26)
11. [BreachNews: BYOD Claims WVU Medicine Breach of Patient Records](https://breachnews.com/ransomware/byod-ransomware-wvu-medicine-claim/) (December 1, 2026, updated December 3)
12. [The Record: Vanderbilt cybersecurity incident impacting campus devices and systems](https://therecord.media/vanderbilt-cyberattack-ransomware-alert) (November 9, 2026)
13. [BleepingComputer: Vanderbilt University hit in BYOD ransomware attack, data theft claimed](https://www.bleepingcomputer.com/news/security/vanderbilt-university-hit-in-byod-ransomware-attack-data-theft-claimed/) (November 9, 2026)
14. [Gizmodo: Attackers Claim to Have Stolen Data on Over 1 Million Vanderbilt Students and Staff](https://gizmodo.com/attackers-claim-to-have-stolen-data-on-over-1-million-vanderbilt-students-and-staff-2000837388)

WVU breach alert page:

15. [WVU Medicine: Privacy and Breach Alerts](https://wvumedicine.org/about-us/privacy-alerts/) (checked December 3, 2026)
