// Example requests per tool group for semantic routing (independent of the evaluation set in tests).
import type { ToolGroup } from './toolRouter'

export const ROUTING_EXAMPLES: Partial<Record<ToolGroup, string[]>> = {
  productivity: ['remind me to buy milk as a task', 'what is on my to-do list', 'create a project for the website launch', 'save this as a note'],
  calendar: ['am I free on Tuesday at noon', 'move my meeting with Alex to next week', 'what meetings do I have today', 'book a haircut on Saturday morning'],
  email: ['check my inbox', 'did the recruiter write back', 'send an email to my manager', 'search my mail for the invoice'],
  information: ['what is the capital of Peru', 'latest headlines', 'will it rain tomorrow', 'look up the population of Tokyo'],
  system: ['turn the volume down', 'how much battery is left', 'connect my AirPods', 'why is my Mac running slow'],
  finance: ['what is my net worth', 'how much do I spend on groceries', 'set a budget for dining out', 'record a transaction', 'how are my stocks doing today', 'what is shopify trading at', 'should I be worried about my bank stocks', 'I bought 10 shares of apple'],
  visual: ['visualise the solar system', 'show me how a car engine works', 'graph y equals x squared', 'draw a flowchart of the process'],
  desktop: ['open Xcode', 'launch my dev environment', 'play the next song', 'run my backup script'],
  files: ['find the spreadsheet with my taxes', 'read this PDF', 'create a text file on my desktop', 'move the report to the trash'],
  vision: ['what do you see on my camera', 'look at this', 'what is on my screen right now', 'read the label I am holding'],
  archive: ['show my vacation pictures', 'find the video of the concert', 'organise my screenshots into a collection'],
  performance: ['how are my goals going', 'what should I focus on today', 'track time on the thesis', 'will I finish the project on time'],
  documents: ['organise my documents folder', 'find duplicate files', 'tidy up my desktop', 'undo the last clean up'],
  studio: ['edit a video of my holiday', 'write a script for a youtube video', 'render the final cut', 'make a storyboard for an ad'],
  chess: ['teach me the Sicilian defence', 'analyse this chess position', 'give me a tactics puzzle', 'what was my blunder'],
  science: ['how is the planet discovery going', 'tell me about TOI 700', 'search the astronomy papers about hot jupiters', 'investigate this star'],
  engineering: ['my build is failing with an error', 'why does this test fail', 'refactor the payment module', 'fix the crash in the login code', 'review the changes in my repository', 'debug this stack trace'],
  strategy: ['what should I build next', 'show me the business opportunities you found', 'any gaps in the market', 'turn this idea into a project'],
  looks: ['what hairstyle suits me', 'build me a skincare routine', 'what should I wear to a wedding', 'is this moisturiser good for oily skin'],
  web: ['go to this website and sign up', 'buy this product online', 'monitor this page for changes', 'research this topic across several websites'],
  design: ['design a kitchen in 3D', 'plan the layout of my bedroom', 'add a pool to the backyard design'],
  browser: ['click the button on the page I have open in Safari', 'read the page in my current tab', 'scroll down in Safari', 'download the file from my open tab'],
  accessibility: ['press the save button in Pages', 'choose File then Export in Keynote', 'type my name into the field in this app'],
  notion: ['add this to my Notion workspace', 'search my Notion pages', 'what projects am I currently working on', 'summarise my latest ideas', 'what goals have I set'],
  canva: ['make a presentation in Canva', 'design a poster for the event']
}
